import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperTitle from "metascraper-title";
import { EVENT_CONSTANTS, NETWORK_CONSTANTS } from "../../common/constants";
import type { EntryDetails } from "../../common/types";
import {
	calculateSortDateTime,
	processDateInfo,
	processTimeInfo,
} from "../../common/utils/datetime-utils";
import { getMapLink } from "../../common/utils/event-utils";
import { RetriableError, retry } from "../../common/utils/retry-utils";
import { getMimeTypeExtension, isValidUrl } from "../../common/utils/url-utils";
import type { AiProvider } from "../declarations";
import { generateImageHash } from "../utils/crypto-utils";
import { networkRequest } from "../utils/network-utils";
import type { AiClient } from "./ai-client";
import { DebugLogger } from "./debug-logger";
import type { FaviconService } from "./favicon";
import { ParserRegistry } from "./parsers";
import { InstagramParser } from "./parsers/instagram";
import eventPromptTemplate from "./prompts/event.txt?raw";
import eventPhotoPromptTemplate from "./prompts/event_photo.txt?raw";
import { cleanHtmlForAi, decodeAllEscapes } from "./text-utils";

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
		private faviconService: FaviconService,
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
		postDate?: string,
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

		let processedPrompt = promptTemplate
			.replace("{{CURRENT_YEAR}}", currentYear.toString())
			.replace("{{TIMEZONE}}", currentTimezone)
			.replace("{{BROWSER_LANGUAGE}}", browserLanguage);

		if (postDate) {
			processedPrompt += `\n\nContext: The content being analyzed was posted on ${postDate}. Use this to resolve relative dates like "this Saturday" or "tomorrow".`;
		}

		return processedPrompt;
	}

	/**
	 * Parses event details from a photo URL using a vision model.
	 * @param photoUrl The publicly accessible URL of the photo (e.g., R2 public URL).
	 * @param visitorTimezone Optional visitor timezone.
	 * @param visitorLanguage Optional visitor language (e.g., "en", "es").
	 * @returns A promise resolving to the extracted event details object.
	 */
	async parseEventDetailsFromPhotoUrl(
		photoUrl: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
	) {
		const startTime = performance.now();
		const timings: Record<string, number> = {};

		if (!isValidUrl(photoUrl)) {
			console.warn("Invalid photo URL provided for analysis:", photoUrl);
			return this.getFallback();
		}

		try {
			const processStart = performance.now();
			const processedPrompt = this._preparePromptContext(
				eventPhotoPromptTemplate,
				visitorTimezone,
				visitorLanguage,
			);
			timings.process = performance.now() - processStart;

			// Prepare messages for Groq Vision API using the photo URL
			const messages: any = [
				{ role: "system", content: processedPrompt },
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

			const aiStart = performance.now();
			const text = await this.callVision(messages);
			timings.ai = performance.now() - aiStart;

			if (text === null) return null;

			if (!text) {
				console.warn("No content in Groq vision response.");
				return this.getFallback();
			}

			const details = this.parseResponse(text, photoUrl, photoUrl);

			if (!details.title) {
				console.warn("Missing required fields after photo URL parsing");
				return this.getFallback();
			}

			timings.total = performance.now() - startTime;
			console.log(
				`[Photo Analysis] ${photoUrl} took ${timings.total.toFixed(0)}ms (AI: ${timings.ai.toFixed(0)}ms)`,
			);

			return details;
		} catch (error) {
			console.error(`Error during photo URL parsing for ${photoUrl}:`, error);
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
			const response = await networkRequest(imageUrl, {
				headers: {
					Accept:
						"image/avif,image/jxl,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5",
					"Sec-Fetch-Dest": "image",
					"Sec-Fetch-Mode": "no-cors",
					"Sec-Fetch-Site": "cross-site",
				},
			});

			if (!response.ok) {
				console.warn(`Failed to fetch Instagram image: ${response.status}`);
				return null;
			}

			const contentType = response.headers.get("Content-Type");
			const imageBuffer = await response.arrayBuffer();
			const shortHashHex = await generateImageHash(imageBuffer);
			const fileExtension = getMimeTypeExtension(contentType);
			const objectKey = `uploads/${shortHashHex}.${fileExtension}`;

			await this.imageBucket.put(objectKey, imageBuffer, {
				httpMetadata: {
					contentType: contentType || "application/octet-stream",
				},
				customMetadata: { filename: `${shortHashHex}.${fileExtension}` },
			});

			const domain = baseUrl
				? baseUrl.replace(/\/+$/, "")
				: this.publicWorkerUrl;
			return `${domain}/images/${objectKey}`;
		} catch (error) {
			console.error("Error persisting Instagram image:", error);
			return null;
		}
	}

	/**
	 * Main method to fetch content from a URL, parse it using AI, and extract event details.
	 */
	async parseEventDetails(
		url: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		baseUrl?: string,
	) {
		const startTime = performance.now();
		const timings: Record<string, number> = {};

		const decodedUrl = decodeURIComponent(url);
		const cacheKey = `analysis:${decodedUrl}`;

		let image: string | undefined;

		try {
			let initialContent: string | Record<string, any> = "";
			let contentType: "json" | "html" = "html";

			const fetchStart = performance.now();
			const parser = ParserRegistry.getParser(decodedUrl);

			if (parser instanceof InstagramParser) {
				try {
					const result = await parser.fetchContent(decodedUrl);
					initialContent =
						result.type === "json"
							? {
									...(result.content as Record<string, any>),
									og_data: result.og_data,
								}
							: result.content;
					contentType = result.type;
				} catch (error) {
					console.warn("Parser fetch failed:", error);
				}
			}

			if (!initialContent) {
				const response = await networkRequest(decodedUrl);
				initialContent = await response.text();
				contentType = "html";
			}
			timings.fetch = performance.now() - fetchStart;

			let contentForAI: string;
			let imageUploadPromise: Promise<string | null> = Promise.resolve(null);
			let postDateHint: string | undefined;

			const processStart = performance.now();
			if (parser instanceof InstagramParser) {
				const details = parser.parseContent(
					initialContent,
					contentType,
					decodedUrl,
				);
				const imageUrl = clean(details?.image);

				if (imageUrl && isValidUrl(imageUrl)) {
					imageUploadPromise = this.persistInstagramImage(imageUrl, baseUrl);
				}
				image = imageUrl;
				postDateHint = details?.startDate;

				contentForAI = JSON.stringify(
					{
						_type: "instagram",
						caption: details?.description || "",
						accessibility_caption: details?.accessibility_caption || "",
						image: imageUrl,
						hashtags: details?.hashtags || [],
						mentions: details?.mentions || [],
						user: details?.user?.username,
						location_title: details?.location_title,
						location: details?.location,
						post_date: details?.startDate,
					},
					null,
					2,
				);
			} else {
				const htmlContent =
					typeof initialContent === "string"
						? initialContent
						: JSON.stringify(initialContent);

				// Truncate raw HTML to save CPU on cleaning/scraping
				const truncatedHtml = htmlContent.slice(
					0,
					NETWORK_CONSTANTS.MAX_PROCESSING_HTML_CHARS,
				);

				// Extract Favicon in the background if it's HTML
				const domain = new URL(decodedUrl).hostname;
				const extractedFavicon = this.faviconService.extractFaviconFromHtml(
					truncatedHtml,
					decodedUrl,
				);
				if (extractedFavicon) {
					this.faviconService.storeFaviconUrl(domain, extractedFavicon);
				}

				// Run scraper and cleaning in parallel
				const [metadata, textContent] = await Promise.all([
					scraper({ url: decodedUrl, html: truncatedHtml }),
					Promise.resolve().then(() => cleanHtmlForAi(truncatedHtml)),
				]);

				image = clean(metadata.image);

				const jsonLdScripts =
					truncatedHtml.match(
						/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
					) || [];
				const jsonLdContent = jsonLdScripts
					.map((script) => {
						const match = script.match(/>([\s\S]*?)<\/script>/);
						return match ? match[1].trim() : "";
					})
					.join("\n\n");

				contentForAI =
					`${metadata.title}\n${metadata.description}\n\n${jsonLdContent}\n\n${textContent}`.slice(
						0,
						this.maxContentLength,
					);
			}
			timings.process = performance.now() - processStart;

			// Start AI call and Debug Session creation in parallel
			const processedPrompt = this._preparePromptContext(
				eventPromptTemplate,
				visitorTimezone,
				visitorLanguage,
				postDateHint,
			);

			let text: string | null = null;
			let debugUrl = "";
			const aiStart = performance.now();
			const aiRequest = (this.textClient as any).chat.completions.create({
				model: this.textModel,
				messages: [
					{ role: "system", content: processedPrompt },
					{ role: "user", content: contentForAI },
				],
				temperature: 0.1,
				response_format: { type: "json_object" },
			});

			const debugSessionRequest = this.debugLogger.createDebugSession(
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
					performance: { ...timings },
				},
				baseUrl,
			);

			const [completion, dUrl] = await Promise.all([
				aiRequest,
				debugSessionRequest,
			]);
			text = completion.choices[0].message.content;
			debugUrl = dUrl;
			timings.ai = performance.now() - aiStart;

			const r2Url = await imageUploadPromise;
			if (r2Url) image = r2Url;

			if (!text) return this.getFallback({ image });

			timings.total = performance.now() - startTime;
			console.log(
				`[Link Analysis] ${decodedUrl} took ${timings.total.toFixed(0)}ms (Fetch: ${timings.fetch?.toFixed(0)}ms, AI: ${timings.ai?.toFixed(0)}ms)`,
			);

			const details = this.parseResponse(text, image, decodedUrl);

			if (!details.title) {
				console.error("Missing required fields after parsing");
				return this.getFallback({ image });
			}

			// Parallelize final metadata updates (KV and Debug)
			const finalUpdates: Promise<any>[] = [
				this.kv.put(cacheKey, JSON.stringify(details), {
					expirationTtl: 86400,
				}),
				this.debugLogger.updateDebugSession(debugUrl, {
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
					performance: timings,
					parsedResponse: details,
				}),
			];

			// We await them here to ensure they complete before the worker might spin down,
			// but they run in parallel.
			await Promise.all(finalUpdates);

			return details;
		} catch (error) {
			console.error(`Error during event URL parsing for ${url}:`, error);
			return this.getFallback({ image });
		}
	}

	/**
	 * Parse AI response and format it for display.
	 */
	parseResponse(
		text: string,
		extractedImage: string | undefined,
		sourceUrl: string,
	): EntryDetails {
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

			const { startDate, endDate, displayDate } = processDateInfo(data.date);
			const { startTime, endTime, displayTime } = processTimeInfo(data.time);
			const sortDateTime = calculateSortDateTime(startDate, startTime);

			const locationTitle = data.location_title || "";
			const location = data.location || EVENT_CONSTANTS.LOCATION_TBD;
			const isPhysical = data.is_physical_location === true;
			const mapLink = isPhysical ? getMapLink(location) : undefined;

			// Extract image from parsed data if not already provided
			const aiImage =
				data.image ||
				data.display_url ||
				(Array.isArray(data.media) && data.media[0]?.url);

			return {
				title: data.title || "Untitled Event",
				date: displayDate,
				time: displayTime,
				location_title: locationTitle,
				location,
				mapLink,
				description: data.description || "No description available",
				accessibility_caption: data.accessibility_caption || "",
				price: data.price || EVENT_CONSTANTS.PRICE_TBD,
				organizer: data.organizer || EVENT_CONSTANTS.ORGANIZER_TBD,
				image: this.resolveImageUrl(extractedImage ?? aiImage, sourceUrl),
				startDate,
				endDate,
				startTime,
				endTime,
				sortDateTime,
				timezone: data.timezone || undefined,
				isPhysicalLocation: isPhysical,
			};
		} catch (error) {
			console.warn("Warning during JSON parsing in parseResponse:", error);
			const fallback = this.getFallback({ image: extractedImage });
			return {
				...fallback,
				sortDateTime: fallback.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE,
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

	/** Public method specifically for testing the text decoding functionality. */
	testDecodeText(text: string): string {
		return decodeAllEscapes(text);
	}

	/** Returns a default fallback object when parsing fails. */
	private getFallback(fallbackData?: Partial<EntryDetails>): EntryDetails {
		const defaults: EntryDetails = {
			title: EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE,
			description: "No description available.",
			date: EVENT_CONSTANTS.DATE_TBD,
			time: EVENT_CONSTANTS.TIME_TBD,
			location_title: "",
			location: EVENT_CONSTANTS.LOCATION_TBD,
			price: EVENT_CONSTANTS.PRICE_TBD,
			organizer: EVENT_CONSTANTS.ORGANIZER_TBD,
			accessibility_caption: "",
			startDate: undefined,
			endDate: undefined,
			startTime: undefined,
			endTime: undefined,
			sortDateTime: EVENT_CONSTANTS.FALLBACK_DATE,
		};
		return { ...defaults, ...fallbackData };
	}

	/** Resolves an image URL, handling relative paths based on the source URL. */
	private resolveImageUrl(
		imageUrl: string | undefined,
		sourceUrl: string,
	): string | undefined {
		if (!imageUrl) return undefined;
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

	/** Utility method to retrieve debug content from KV storage. */
	async getDebugContent(filename: string): Promise<string | null> {
		try {
			return await this.kv.get(`debug:${filename}`);
		} catch (error) {
			console.error("Failed to retrieve debug content:", error);
			return null;
		}
	}

	/** List all debug files stored in KV. */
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
