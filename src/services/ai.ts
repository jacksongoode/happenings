import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperTitle from "metascraper-title";
import type { EntryDetails } from "../../common/types";
import { RetriableError, retry } from "../../common/utils/retry-utils";
import { getMimeTypeExtension, isValidUrl } from "../../common/utils/url-utils";
import type { AiProvider } from "../declarations";
import {
	calculateSortDateTime,
	processDateInfo,
	processTimeInfo,
} from "../utils/datetime-utils";
import { getRandomUserAgent } from "../utils/user-agents";
import type { AiClient } from "./ai-client";
import { DebugLogger } from "./debug-logger";
import { ParserRegistry } from "./parsers";
import { InstagramParser } from "./parsers/instagram";
import eventPromptTemplate from "./prompts/event.txt?raw";
import eventPhotoPromptTemplate from "./prompts/event_photo.txt?raw";
import { decodeAllEscapes } from "./text-utils";

const scraper = metascraper([
	metascraperTitle(),
	metascraperDescription(),
	metascraperImage(),
]);

/** Normalizes optional string fields to `undefined` if null/empty/whitespace. */
const clean = (v: string | null | undefined): string | undefined =>
	v?.trim() ? v : undefined;

/**
 * Service for fetching, parsing, and extracting event details from URLs and photos using AI.
 * Handles caching, custom parsers (e.g., Instagram), and fallback mechanisms.
 */
export class EventParserService {
	private debugLogger: DebugLogger;

	public getScraper() {
		return scraper;
	}

	constructor(
		private provider: AiProvider,
		private textClient: AiClient,
		private visionClient: AiClient,
		private kv: KVNamespace,
		private imageBucket: R2Bucket,
		private publicWorkerUrl: string,
		private maxContentLength: number,
		private textModel: string,
		private visionModel: string,
		private retryCount: number,
	) {
		this.debugLogger = new DebugLogger(this.kv);
		// Remove trailing slash if present
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	private async callVision(
		messages: any,
		retryDelayMs = 250,
	): Promise<string | null> {
		return retry(
			async () => {
				try {
					const c = await this.visionClient.chat.completions.create({
						model: this.visionModel,
						messages: messages as any,
						temperature: 0.1,
						max_tokens: 4096,
						response_format: { type: "json_object" },
					});
					const text = c.choices[0]?.message?.content;
					if (!text) {
						throw new RetriableError("No content in Groq vision response");
					}
					return text;
				} catch (err) {
					console.warn("Groq vision API error, retrying...", err);
					throw new RetriableError("Groq vision API error");
				}
			},
			this.retryCount,
			retryDelayMs,
		).catch((err) => {
			console.error("Groq vision API error (after retries):", err);
			return null;
		});
	}

	private _preparePromptContext(
		promptTemplate: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
	) {
		const currentYear = new Date().getFullYear();
		const currentTimezone =
			visitorTimezone ??
			Intl.DateTimeFormat().resolvedOptions().timeZone ??
			"UTC";
		const browserLanguage =
			visitorLanguage ||
			Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
			"en";

		const processedPrompt = promptTemplate
			.replace("{{CURRENT_YEAR}}", currentYear.toString())
			.replace("{{TIMEZONE}}", currentTimezone)
			.replace("{{BROWSER_LANGUAGE}}", browserLanguage);

		return processedPrompt;
	}

	/**
	 * Parses event details from a photo URL using a vision model.
	 * @param photoUrl The publicly accessible URL of the photo (e.g., R2 public URL).
	 * @param filename Optional filename for context.
	 * @param visitorTimezone Optional visitor timezone.
	 * @param visitorLanguage Optional visitor language (e.g., "en", "es").
	 * @returns A promise resolving to the extracted event details object.
	 */
	async parseEventDetailsFromPhotoUrl(
		photoUrl: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
	) {
		if (!isValidUrl(photoUrl)) {
			console.warn("Invalid photo URL provided for analysis:", photoUrl);
			return this.getFallback();
		}

		try {
			const processedPrompt = this._preparePromptContext(
				eventPhotoPromptTemplate,
				visitorTimezone,
				visitorLanguage,
			);

			// Prepare messages for Groq Vision API using the photo URL
			// Using multimodal content (image_url) not yet represented in SDK types.

			const messages: any = [
				{
					role: "system",
					content: processedPrompt,
				},
				{
					role: "user",
					content: [
						{
							type: "text",
							text: "Extract event details from the following image. Provide the response strictly as JSON.",
						},
						{
							type: "image_url",
							image_url: { url: photoUrl },
						},
					],
				},
			];

			const text = await this.callVision(messages);
			if (text === null) {
				// Signal the caller to delete the uploaded image on failure after single retry
				return null;
			}

			if (!text) {
				console.warn(
					"No content in Groq vision response (URL method). Full response logged above.",
				);
				return this.getFallback();
			}

			// Use the existing parseResponse, passing the photoUrl as the image source and source URL
			const details = this.parseResponse(text, photoUrl, photoUrl); // Pass photoUrl as sourceUrl too

			if (!details.title || !details.startDate) {
				console.warn(
					"Missing required fields (title or startDate) after photo URL parsing",
				);
				return this.getFallback();
			}

			console.log("Photo URL Details:", details);

			return details;
		} catch (error) {
			console.error(
				`Error during photo URL parsing for ${photoUrl}:`,
				error instanceof Error ? error.message : error,
			);
			return this.getFallback();
		}
	}

	/**
	 * Downloads an image from Instagram using specific headers to avoid 403s,
	 * saves it to R2, and returns the public R2 URL.
	 */
	private async persistInstagramImage(
		imageUrl: string,
		baseUrl?: string,
	): Promise<string | null> {
		if (!imageUrl) return null;

		try {
			const response = await fetch(imageUrl, {
				method: "GET",
				headers: {
					"User-Agent":
						"Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0",
					Accept:
						"image/avif,image/jxl,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5",
					"Accept-Language": "en-US,en;q=0.5",
					"Sec-GPC": "1",
					"Sec-Fetch-Dest": "image",
					"Sec-Fetch-Mode": "no-cors",
					"Sec-Fetch-Site": "cross-site",
					Priority: "u=6, i",
					Pragma: "no-cache",
					"Cache-Control": "no-cache",
				},
				referrer: "https://happenings.now/",
				mode: "cors",
				credentials: "omit",
			} as any);

			if (!response.ok) {
				console.warn(
					`Failed to fetch Instagram image: ${response.status} ${response.statusText}`,
				);
				return null;
			}

			const contentType = response.headers.get("Content-Type");
			const imageBuffer = await response.arrayBuffer();

			// Generate hash for filename
			const hashBuffer = await crypto.subtle.digest("MD5", imageBuffer);
			const hashArray = Array.from(new Uint8Array(hashBuffer));
			const fullHashHex = hashArray
				.map((b) => b.toString(16).padStart(2, "0"))
				.join("");
			const shortHashHex = fullHashHex.substring(0, 16);
			const fileExtension = getMimeTypeExtension(contentType);

			const hashBasedFilename = `${shortHashHex}.${fileExtension}`;
			const objectKey = `uploads/${hashBasedFilename}`;

			// Save to R2
			await this.imageBucket.put(objectKey, imageBuffer, {
				httpMetadata: {
					contentType: contentType || "application/octet-stream",
				},
				customMetadata: { filename: hashBasedFilename },
			});

			// Construct public URL
			const domain = baseUrl
				? baseUrl.replace(/\/+$/, "")
				: this.publicWorkerUrl;
			const publicUrl = `${domain}/images/${objectKey}`;
			return publicUrl;
		} catch (error) {
			console.error("Error persisting Instagram image:", error);
			return null;
		}
	}

	/**
	 * Main method to fetch content from a URL, parse it using AI, and extract event details.
	 * Uses caching to avoid re-parsing recently analyzed URLs.
	 * Handles specific parsers (like Instagram) before falling back to general AI parsing.
	 * @param url The URL of the event page to parse.
	 * @param visitorTimezone Optional: The IANA timezone string of the visitor (e.g., "America/Los_Angeles").
	 * @param visitorLanguage Optional: The language code of the visitor (e.g., "en", "es").
	 * @returns A promise resolving to the extracted event details object, or a fallback object on failure.
	 */
	async parseEventDetails(
		url: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		baseUrl?: string,
	) {
		const decodedUrl = decodeURIComponent(url);
		const cacheKey = `analysis:${decodedUrl}`;

		let image: string | undefined;

		try {
			// const cached = await this.kv.get(cacheKey);
			// if (cached) {
			// 	const parsedCache = JSON.parse(cached);
			// 	// Normalize legacy cached entries (image may have been stored as null previously)
			// 	if (parsedCache && typeof parsedCache === "object") {
			// 		if (parsedCache.image === null) {
			// 			delete parsedCache.image; // standardize: treat null as absent
			// 		}
			// 	}
			// 	// Only invalidate cache if required core fields are missing
			// 	if (!parsedCache.title || !parsedCache.startDate) {
			// 		await this.kv.delete(cacheKey);
			// 	} else {
			// 		return parsedCache;
			// 	}
			// }

			let initialContent: string | Record<string, any> = "";
			let contentType: "json" | "html" = "html";

			const parser = ParserRegistry.getParser(decodedUrl);
			if (parser) {
				try {
					if (parser instanceof InstagramParser) {
						const result = await parser.fetchContent(decodedUrl);
						initialContent =
							result.type === "json"
								? {
										...(result.content as Record<string, any>),
										og_data: result.og_data,
									}
								: result.content;
						contentType = result.type;
					}
				} catch (error) {
					console.warn("Parser fetch failed:", error);
				}
			}

			if (!initialContent) {
				const response = await retry(async () => {
					const res = await fetch(decodedUrl, {
						headers: {
							"User-Agent": getRandomUserAgent(),
							Accept:
								"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
							"Accept-Language": "en-US,en;q=0.5",
						},
					});
					if (!res.ok) {
						throw new RetriableError(`Fetch failed with status ${res.status}`);
					}
					return res;
				});

				initialContent = await response.text();
				contentType = "html";
			}

			let contentForAI: string;

			let imageUploadPromise: Promise<string | null> = Promise.resolve(null);

			if (parser instanceof InstagramParser) {
				const details = parser.parseContent(initialContent, contentType);
				const imageUrl = clean(details?.image);

				// Persist Instagram image to R2 to avoid expiration
				// Start this in parallel with AI request
				if (imageUrl && isValidUrl(imageUrl)) {
					imageUploadPromise = this.persistInstagramImage(imageUrl, baseUrl);
				}
				image = imageUrl;

				const aiInput = {
					_type: "instagram",
					caption: details?.description || "",
					accessibility_caption: details?.accessibility_caption || "",
					image: imageUrl,
					hashtags: details?.hashtags || [],
					mentions: details?.mentions || [],
					user: details?.user?.username,
				};
				contentForAI = JSON.stringify(aiInput, null, 2);
			} else {
				const htmlContent =
					typeof initialContent === "string"
						? initialContent
						: JSON.stringify(initialContent);
				const metadata = await scraper({ url: decodedUrl, html: htmlContent });
				image = clean(metadata.image);

				// 1. Extract JSON-LD scripts to preserve structured data
				const jsonLdScripts =
					htmlContent.match(
						/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
					) || [];
				const jsonLdContent = jsonLdScripts
					.map((script) => {
						const match = script.match(/>([\s\S]*?)<\/script>/);
						return match ? match[1].trim() : "";
					})
					.join("\n\n");

				// 2. Clean the rest of the HTML for general context
				const textContent = htmlContent
					.replace(/<style[^>]*>.*?<\/style>/gs, " ") // Remove styles non-greedily
					.replace(/<script[^>]*>.*?<\/script>/gs, " ") // Remove all scripts non-greedily
					.replace(/<br\s*\/?>/gi, "\n") // Convert <br> to newlines
					.replace(/<(p|div|h[1-6]|li)[^>]*>/gi, "\n") // Add newline before block elements
					.replace(/<[^>]+>/g, " ") // Remove remaining tags
					.replace(/\s+/g, " ")
					.trim();

				// 3. Combine, prioritizing metadata and structured data
				contentForAI = `${metadata.title}
${metadata.description}

${jsonLdContent}

${textContent}`.slice(
					0,
					this.maxContentLength, // Truncate only the final combined string
				);
			}

			const debugUrl = await this.debugLogger.createDebugSession(
				{
					url: decodedUrl,
					parser: parser?.constructor.name,
					image,
					originalSize:
						typeof initialContent === "string"
							? initialContent.length
							: JSON.stringify(initialContent).length,
					processedSize: contentForAI.length,
					originalContent: initialContent,
					processedContent: contentForAI,
				},
				baseUrl,
			);

			const processedPrompt = this._preparePromptContext(
				eventPromptTemplate,
				visitorTimezone,
				visitorLanguage,
			);

			let text: string | null = null;
			try {
				const completion = await (
					this.textClient as any
				).chat.completions.create({
					model: this.textModel,
					messages: [
						{ role: "system", content: processedPrompt },
						{ role: "user", content: contentForAI },
					],
					temperature: 0.1,
					response_format: { type: "json_object" },
				});
				text = completion.choices[0].message.content;
			} catch (err) {
				console.warn(`${this.provider} API error (SDK):`, err);
				const errorMessage = err instanceof Error ? err.message : String(err);
				return this.getFallback({
					image,
					error: `AI text parsing failed: ${errorMessage}`,
				});
			}

			// Await the image upload now that AI is done
			const r2Url = await imageUploadPromise;
			if (r2Url) {
				image = r2Url;
			}

			if (!text) {
				console.warn(`No content in ${this.provider} URL response`);
				return this.getFallback({ image });
			}

			await this.debugLogger.updateDebugSession(debugUrl, {
				url: decodedUrl,
				parser: parser?.constructor.name,
				image,
				originalSize:
					typeof initialContent === "string"
						? initialContent.length
						: JSON.stringify(initialContent).length,
				processedSize: contentForAI.length,
				originalContent: initialContent,
				processedContent: contentForAI,
				aiResponse: text,
				parsedResponse: (() => {
					try {
						return JSON.parse(decodeAllEscapes(text));
					} catch (_e) {
						return { error: "Failed to parse AI response" };
					}
				})(),
			});

			const details = this.parseResponse(text, image, decodedUrl);

			if (!details.title || !details.startDate) {
				console.error(
					"Missing required fields (title or startDate) after parsing",
				);
				return this.getFallback({ image });
			}

			console.log("Details:", details);

			await this.kv.put(cacheKey, JSON.stringify(details));
			return details;
		} catch (error) {
			console.error(
				`Error during event URL parsing for ${url}:`,
				error instanceof Error ? error.message : error,
			);
			return this.getFallback({ image });
		}
	}

	/**
	 * Parse AI response and format it for display.
	 * @param text The raw JSON string from the AI.
	 * @param extractedImage The image URL extracted from metadata (optional). May be null.
	 * @param sourceUrl The original URL the content was fetched from (used to resolve relative image paths).
	 */
	parseResponse(
		text: string,
		extractedImage: string | undefined,
		sourceUrl: string,
	) {
		// Handle invalid input immediately.
		if (!text) {
			console.warn("parseResponse received empty text.");
			return this.getFallback({
				description: "Unable to parse event: LLM returned empty response",
				url: sourceUrl,
			});
		}

		try {
			const data = JSON.parse(decodeAllEscapes(text));
			this.cleanAllTextFields(data);

			// Process Date and Time using imported utility functions
			const { startDate, endDate, displayDate } = processDateInfo(data.date);
			const { startTime, endTime, displayTime } = processTimeInfo(data.time);

			// Calculate SortDateTime using shared helper
			const sortDateTime = calculateSortDateTime(startDate, startTime);

			// Generate Map Link
			const locationTitle = data.location_title || "";
			const location = data.location || "Location Unknown";
			const isPhysical = data.is_physical_location === true;
			// Ensure mapLink is string | undefined
			const mapLink =
				location && isPhysical
					? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`
					: undefined;

			return {
				title: data.title || "Untitled Event",
				date: displayDate,
				time: displayTime,
				location_title: locationTitle,
				location,
				mapLink,
				description: data.description || "No description available",
				accessibility_caption: data.accessibility_caption || "",
				price: data.price || "Price not specified",
				organizer: data.organizer || "Organizer not specified",
				image: this.resolveImageUrl(
					extractedImage ?? this.extractImageUrl(text),
					sourceUrl,
				), // Resolve potential relative URL

				// Include structured data from helpers
				startDate,
				endDate,
				startTime,
				endTime,
				sortDateTime,
				// Extract timezone from AI response, fallback to undefined if null/missing
				timezone: data.timezone || undefined,
				isPhysicalLocation: isPhysical,
			};
		} catch (error) {
			console.warn("Warning during JSON parsing in parseResponse:", error);
			// Use the original extractedImage for the fallback if parsing fails
			// Use the original extractedImage for the fallback if parsing fails
			const fallback = this.getFallback({ image: extractedImage });
			return {
				...fallback,
				sortDateTime: fallback.sortDateTime || "9999-12-31T23:59:59",
			};
		}
	}

	/** Recursively decodes escaped characters in all string fields of an object. */
	private cleanAllTextFields(obj: any): void {
		if (!obj || typeof obj !== "object") return;

		for (const key in obj) {
			if (Object.hasOwn(obj, key)) {
				const value = obj[key];

				if (typeof value === "string") {
					obj[key] = decodeAllEscapes(value);
				} else if (typeof value === "object" && value !== null) {
					this.cleanAllTextFields(value);
				}
			}
		}
	}

	/**
	 * Public method specifically for testing the text decoding functionality.
	 * Applies the same decoding logic used internally.
	 * @param text The text string to decode.
	 * @returns The decoded text string.
	 */
	testDecodeText(text: string): string {
		return decodeAllEscapes(text);
	}

	/** Returns a default fallback object when parsing fails. */
	private getFallback(fallbackData?: Partial<EntryDetails>): EntryDetails {
		const defaults: EntryDetails = {
			title: "Unable to parse event",
			description: "No description available.",
			date: "Date TBD",
			time: "No specific time",
			location_title: "",
			location: "Location unknown",
			price: "Price not specified",
			organizer: "Organizer not specified",
			accessibility_caption: "",
			startDate: undefined,
			endDate: undefined,
			startTime: undefined,
			endTime: undefined,
			sortDateTime: "9999-12-31T23:59:59",
		};
		return { ...defaults, ...fallbackData };
	}

	/**
	 * Extracts an image URL from the AI's raw text response using a priority of patterns.
	 * 1. "image": "..."
	 * 2. First image in a "media" array.
	 * 3. "display_url": "..."
	 */
	private extractImageUrl(text: string): string | undefined {
		if (!text) return undefined;

		// 1. Direct "image": "..."
		const direct = text.match(/"image"\s*:\s*"([^"]+)"/);
		if (direct?.[1]) return direct[1];

		// 2. media array first image entry
		const media = text.match(
			/"media"\s*:\s*\[\s*{\s*"type"\s*:\s*"image"\s*,\s*"url"\s*:\s*"([^"]+)"/,
		);
		if (media?.[1]) return media[1];

		// 3. display_url style (some graph objects)
		const display = text.match(/"display_url"\s*:\s*"([^"]+)"/);
		if (display?.[1]) return display[1];

		return undefined;
	}

	/**
	 * Resolves an image URL, handling relative paths based on the source URL.
	 * @param imageUrl The image URL to resolve (may be relative or absolute).
	 * @param sourceUrl The original URL the content was fetched from.
	 * @returns The absolute image URL (string) or undefined if no valid image URL could be determined.
	 */
	private resolveImageUrl(
		imageUrl: string | undefined,
		sourceUrl: string,
	): string | undefined {
		if (!imageUrl) {
			return undefined;
		}

		try {
			const resolvedUrl = new URL(imageUrl, sourceUrl);

			if (
				resolvedUrl.protocol === "http:" ||
				resolvedUrl.protocol === "https:"
			) {
				return resolvedUrl.href;
			}
			console.warn(
				`Resolved URL "${resolvedUrl.href}" has non-HTTP(S) protocol.`,
			);
		} catch (_e) {}

		return undefined;
	}

	/**
	 * Utility method to retrieve debug content from KV storage.
	 * @param filename The filename to retrieve (without 'debug:' prefix).
	 * @returns The debug content or null if not found.
	 */
	async getDebugContent(filename: string): Promise<string | null> {
		try {
			return await this.kv.get(`debug:${filename}`);
		} catch (error) {
			console.error("Failed to retrieve debug content:", error);
			return null;
		}
	}

	/**
	 * List all debug files stored in KV.
	 * @returns Array of debug file keys.
	 */
	async listDebugFiles(): Promise<string[]> {
		try {
			const list = await this.kv.list({ prefix: "debug:" });
			return list.keys.map((key) => key.name.replace("debug:", ""));
		} catch (error) {
			console.error("Failed to list debug files:", error);
			return [];
		}
	}
}
