import type { KVNamespace } from "@cloudflare/workers-types";
import dayjs from "dayjs";
import { isValidUrl } from "../../common/utils/url-utils";
import { processDateInfo, processTimeInfo } from "../utils/datetime-utils";
import { DebugLogger } from "../utils/debug-utils";
import { decodeAllEscapes } from "../utils/string-utils";
import { ParserRegistry } from "./parsers";
import { InstagramParser } from "./parsers/instagram";
import eventPromptTemplate from "./prompts/event.txt?raw";
import eventPhotoPromptTemplate from "./prompts/event_photo.txt?raw";

/**
 * Service class responsible for fetching content from a URL, using AI to parse
 * event details, and formatting the results.
 * Includes caching and handling for specific website parsers.
 */
export class EventParserService {
	private debugLogger: DebugLogger;

	/**
	 * Creates an instance of the EventParserService.
	 * @param apiKey The API key for the Groq service.
	 * @param kv The KVNamespace for caching results.
	 */
	constructor(
		private apiKey: string,
		private kv: KVNamespace,
	) {
		if (!this.apiKey) {
			console.error("Missing Groq API key");
		}
		this.debugLogger = new DebugLogger(this.kv);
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
		filename?: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
	) {
		if (!this.apiKey) {
			console.error("No API key available for photo URL analysis");
			return this.getFallback(photoUrl); // Use photoUrl as potential image fallback
		}
		if (!isValidUrl(photoUrl)) {
			console.error("Invalid photo URL provided for analysis:", photoUrl);
			return this.getFallback(photoUrl);
		}

		try {
			const currentYear = new Date().getFullYear();
			const currentTimezone =
				visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
			const browserLanguage =
				visitorLanguage ||
				Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
				"en";
			const processedPrompt = eventPhotoPromptTemplate
				.replace("{{CURRENT_YEAR}}", currentYear.toString())
				.replace("{{TIMEZONE}}", currentTimezone)
				.replace("{{BROWSER_LANGUAGE}}", browserLanguage);

			// Prepare messages for Groq Vision API using the photo URL
			const messages = [
				{
					role: "system",
					content: processedPrompt,
				},
				{
					role: "user",
					content: [
						{
							type: "text",
							text: `Extract event details from the following image. Provide the response in the requested JSON format.`,
						},
						{
							type: "image_url",
							image_url: {
								url: photoUrl, // Pass the R2 public URL
							},
						},
					],
				},
			];

			console.log("Sending photo URL to Groq Vision API:", photoUrl);
			let groqResponse: Response;
			try {
				groqResponse = await fetch(
					"https://api.groq.com/openai/v1/chat/completions",
					{
						method: "POST",
						headers: {
							Authorization: "Bearer " + this.apiKey,
							"Content-Type": "application/json",
						},
						body: JSON.stringify({
							model: "meta-llama/llama-4-maverick-17b-128e-instruct",
							messages: messages,
							temperature: 0.1,
							max_completion_tokens: 2048,
							response_format: { type: "json_object" },
						}),
					},
				);
			} catch (fetchError) {
				console.error(
					`Groq vision API fetch failed (URL method) for ${photoUrl}:`,
					fetchError instanceof Error ? fetchError.message : fetchError,
				);
				return this.getFallback(photoUrl);
			}

			if (!groqResponse.ok) {
				const errorText = await groqResponse.text();
				console.error("Groq vision API error (URL method):", errorText);
				return this.getFallback(photoUrl);
			}

			let rawResponseText = "";
			let result: Record<string, any> | null = null;
			try {
				rawResponseText = await groqResponse.text();
				result = JSON.parse(rawResponseText);
			} catch (e) {
				const error = e instanceof Error ? e.message : e;
				console.error(
					`Failed to read or parse Groq vision API response (URL method) for ${photoUrl}. Raw text (if available) logged above. Error:`,
					error,
				);
				return this.getFallback(photoUrl);
			}

			const text = result?.choices?.[0]?.message?.content;

			if (!text) {
				console.error(
					"No content in Groq vision response (URL method). Full response logged above.",
				);
				return this.getFallback(photoUrl);
			}

			// Use the existing parseResponse, passing the photoUrl as the image source and source URL
			const details = this.parseResponse(text, photoUrl, photoUrl); // Pass photoUrl as sourceUrl too

			if (!details.title || !details.startDate) {
				console.error(
					"Missing required fields (title or startDate) after photo URL parsing",
				);
				return this.getFallback(photoUrl);
			}

			console.log("Photo URL Details:", details);

			// await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 }); // Add caching if desired

			return details;
		} catch (error) {
			console.error(
				`Error during photo URL parsing for ${photoUrl}:`,
				error instanceof Error ? error.message : error,
			);
			return this.getFallback(photoUrl);
		}
	}

	/**
	 * Clean HTML text for processing - removes scripts, styles, and HTML tags
	 */
	private cleanHtml(html: string): string {
		return html
			.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
			.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
			.replace(/<[^>]+>/g, " ")
			.replace(/<!--.*?-->/gs, "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 30000);
	}

	/**
	 * Extract metadata from HTML including Open Graph tags
	 */
	private extractMetadata(html: string): { [key: string]: string } {
		const metadata: { [key: string]: string } = {};

		// Extract Open Graph image first
		const ogImageMatch = html.match(
			/<meta\s+property="og:image"\s+content="([^"]*)"/i,
		);
		if (ogImageMatch?.[1]) {
			metadata.image = ogImageMatch[1];
		}

		// If no OG image, try extracting from JSON-LD
		if (!metadata.image) {
			const jsonLdMatch = html.match(
				/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i,
			);
			if (jsonLdMatch?.[1]) {
				try {
					const jsonContent = JSON.parse(jsonLdMatch[1]);

					// Slightly more concise helper
					const getImageUrl = (imageInfo: any): string | undefined => {
						if (typeof imageInfo === "string") return imageInfo;
						const img = Array.isArray(imageInfo) ? imageInfo[0] : imageInfo;
						if (typeof img === "string") return img;
						if (typeof img === "object" && img !== null) {
							return img.url || img.contentUrl || img["@id"];
						}
						return undefined;
					};

					// Check potential sources: root object, then first @graph element (if it exists)
					const potentialSources = [
						jsonContent,
						jsonContent["@graph"]?.[0],
					].filter(Boolean);

					for (const source of potentialSources) {
						const foundImage = getImageUrl(source?.image);
						if (foundImage) {
							metadata.image = foundImage;
							break; // Found the first one, stop checking
						}
					}
				} catch (e) {
					console.warn("Failed to parse JSON-LD script content:", e);
				}
			}
		}

		// Extract Open Graph title
		const ogTitleMatch = html.match(
			/<meta\s+property="og:title"\s+content="([^"]*)"/i,
		);
		if (ogTitleMatch?.[1]) {
			metadata.title = ogTitleMatch[1];
		}

		// Extract Open Graph description
		const ogDescMatch = html.match(
			/<meta\s+property="og:description"\s+content="([^"]*)"/i,
		);
		if (ogDescMatch?.[1]) {
			metadata.description = ogDescMatch[1];
		}

		return metadata;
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
	) {
		if (!this.apiKey) {
			console.error("No API key available");
			return this.getFallback();
		}

		const decodedUrl = decodeURIComponent(url);
		const cacheKey = `analysis:${decodedUrl}`;

		// Declare image variable outside the try block
		let image: string | null = null;

		try {
			const cached = await this.kv.get(cacheKey);
			if (cached) {
				const parsedCache = JSON.parse(cached);
				// Also invalidate cache if the image is missing
				if (
					!parsedCache.title ||
					!parsedCache.startDate ||
					!parsedCache.image
				) {
					// Check for startDate now
					await this.kv.delete(cacheKey);
				} else {
					return parsedCache;
				}
			}

			let initialContent: string | Record<string, any> = "";
			let contentType: "json" | "html" = "html";

			// Check for custom parser first
			const parser = ParserRegistry.getParser(decodedUrl);
			if (parser) {
				try {
					// Use the parser's fetch method if it's an Instagram parser
					if (parser instanceof InstagramParser) {
						const result = await parser.fetchContent(decodedUrl);
						initialContent = result.content;
						contentType = result.type;
					}
				} catch (error) {
					console.error("Parser fetch failed:", error);
				}
			}

			// If we haven't gotten content yet, try regular fetch
			if (!initialContent) {
				const response = await fetch(decodedUrl, {
					headers: {
						"User-Agent":
							"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
						Accept:
							"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
						"Accept-Language": "en-US,en;q=0.5",
					},
				});

				if (!response.ok) {
					console.error(`Fetch failed for ${url}: ${response.status}`);
					return this.getFallback();
				}

				initialContent = await response.text();
				contentType = "html";
			}

			// Pre-process content for AI
			let contentForAI: string;
			// image is declared outside now, assign here
			image = null;

			// Use custom parser if available, otherwise process as HTML
			if (parser instanceof InstagramParser) {
				// Parse the Instagram content using the already-fetched data
				const details = parser.parseContent(initialContent, contentType);
				image = details?.image || null;

				// Construct the input for the AI using the parsed details
				const aiInput = {
					_type: "instagram",
					caption: details?.description || "",
					accessibility_caption: details?.accessibility_caption || "",
					image: details?.image,
					hashtags: details?.hashtags || [],
					mentions: details?.mentions || [],
					user: details?.user?.username,
				};
				contentForAI = JSON.stringify(aiInput, null, 2);
			} else {
				// Handle as HTML content
				const htmlContent =
					typeof initialContent === "string"
						? initialContent
						: JSON.stringify(initialContent);
				const metadata = this.extractMetadata(htmlContent);
				image = metadata.image || null;
				contentForAI = this.cleanHtml(htmlContent);
			}

			// Debug: Create debug session
			const debugUrl = await this.debugLogger.createDebugSession({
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
			});

			const currentYear = new Date().getFullYear();
			// Use visitor's timezone if provided, otherwise default to server's timezone
			const currentTimezone =
				visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
			const browserLanguage =
				visitorLanguage ||
				Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
				"en";
			const processedPrompt = eventPromptTemplate
				.replace("{{CURRENT_YEAR}}", currentYear.toString())
				.replace("{{TIMEZONE}}", currentTimezone)
				.replace("{{BROWSER_LANGUAGE}}", browserLanguage);

			const groqResponse = await fetch(
				"https://api.groq.com/openai/v1/chat/completions",
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${this.apiKey}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						// model: 'llama-3.1-8b-instant',
						model: "llama-3.3-70b-versatile",
						messages: [
							{
								role: "system",
								content: processedPrompt,
							},
							{
								role: "user",
								content: contentForAI,
							},
						],
						temperature: 0.1,
						response_format: { type: "json_object" },
					}),
				},
			);

			if (!groqResponse.ok) {
				const errorText = await groqResponse.text();
				console.error("Groq API error:", errorText);
				return this.getFallback(image);
			}

			const result = (await groqResponse.json()) as Record<string, any>;

			const text = result.choices?.[0]?.message?.content;
			if (!text) {
				console.error("No content in Groq URL response");
				return this.getFallback(image);
			}

			// Update debug content with AI response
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
					} catch (e) {
						return { error: "Failed to parse AI response" };
					}
				})(),
			});

			// Pass the potentially extracted metadata image and the original URL to parseResponse
			const details = this.parseResponse(text, image, decodedUrl); // Pass decodedUrl as sourceUrl

			if (!details.title || !details.startDate) {
				// Check startDate instead of date
				console.error(
					"Missing required fields (title or startDate) after parsing",
				);
				return this.getFallback(image);
			}

			console.log("Details:", details);

			await this.kv.put(cacheKey, JSON.stringify(details), {
				expirationTtl: 86400,
			});
			return details;
		} catch (error) {
			console.error(
				`Error during event URL parsing for ${url}:`,
				error instanceof Error ? error.message : error,
			);
			// image is now accessible here
			return this.getFallback(image);
		}
	}

	/**
	 * Parse AI response and format it for display.
	 * @param text The raw JSON string from the AI.
	 * @param extractedImage The image URL extracted from metadata (or null).
	 * @param sourceUrl The original URL the content was fetched from (used to resolve relative image paths).
	 */
	private parseResponse(
		text: string,
		extractedImage: string | null,
		sourceUrl: string,
	) {
		try {
			const data = JSON.parse(decodeAllEscapes(text));
			this.cleanAllTextFields(data);

			// Process Date and Time using imported utility functions
			const { startDate, endDate, displayDate } = processDateInfo(data.date);
			const { startTime, endTime, displayTime } = processTimeInfo(data.time);

			// Calculate SortDateTime
			const sortDateTime = startDate
				? `${startDate}T${startTime ? dayjs(startTime, "hh:mm A").format("HH:mm:ss") : "00:00:00"}`
				: "9999-12-31T00:00:00";

			// Generate Map Link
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
				location,
				mapLink,
				description: data.description || "No description available",
				accessibility_caption: data.accessibility_caption || "",
				price: data.price || "Price not specified",
				organizer: data.organizer || "Organizer not specified",
				image: this.resolveImageUrl(
					extractedImage || this.extractImageUrl(text),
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
			console.error("Error during parseResponse processing:", error);
			// Use the original extractedImage for the fallback if parsing fails
			return {
				...this.getFallback(extractedImage), // Ensure fallback includes necessary fields
				sortDateTime: "9999-12-31T23:59:59",
			};
		}
	}

	/**
	 * Recursively clean all string fields in an object
	 */
	private cleanAllTextFields(obj: any): void {
		if (!obj || typeof obj !== "object") return;

		// Process all properties of the object
		for (const key in obj) {
			if (Object.hasOwn(obj, key)) {
				const value = obj[key];

				// Clean string values
				if (typeof value === "string") {
					obj[key] = decodeAllEscapes(value);
				}
				// Recursively process objects and arrays
				else if (typeof value === "object" && value !== null) {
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

	/**
	 * Get default fallback values when parsing fails. Accepts an optional image URL/Data URL.
	 * Returns image as string | undefined.
	 */
	private getFallback(image: string | null = null) {
		return {
			title: "Unable to parse event",
			date: "Date TBD",
			time: "No specific time",
			location: "Location unknown",
			description: "No description available",
			price: "Price not specified",
			organizer: "Organizer not specified",
			image: image || undefined,
			accessibility_caption: "",
			startDate: undefined,
			endDate: undefined,
			startTime: undefined,
			endTime: undefined,
			sortDateTime: "9999-12-31T23:59:59",
		};
	}

	/**
	 * Extract image URL from AI response text.
	 * Returns string | undefined.
	 */
	private extractImageUrl(text: string): string | undefined {
		// Check for direct image property
		const imageMatch = text.match(/"image":\s*"([^"]*)"/);
		if (imageMatch && imageMatch[1]) {
			return imageMatch[1];
		}

		// Check if this might be Instagram data with a nested media object
		const originalText = text.replace(/\\"/g, '"'); // Fix potential escaping issues
		const mediaMatch = originalText.match(
			/"media":\s*\[\s*{\s*"type":\s*"[^"]*",\s*"url":\s*"([^"]*)"/,
		);
		if (mediaMatch && mediaMatch[1]) {
			return mediaMatch[1];
		}

		return undefined; // Return undefined instead of null
	}

	/**
	 * Resolves an image URL, handling relative paths based on the source URL.
	 * @param imageUrl The image URL to resolve (can be null, relative, or absolute).
	 * @param sourceUrl The original URL the content was fetched from.
	 * @returns The absolute image URL (string) or undefined if no valid image URL could be determined.
	 */
	private resolveImageUrl(
		imageUrl: string | null | undefined,
		sourceUrl: string,
	): string | undefined {
		if (!imageUrl) {
			return undefined;
		}

		try {
			// Attempt to resolve imageUrl against sourceUrl.
			const resolvedUrl = new URL(imageUrl, sourceUrl);

			if (
				resolvedUrl.protocol === "http:" ||
				resolvedUrl.protocol === "https:"
			) {
				return resolvedUrl.href;
			}
			// If protocol is something else, treat it as unresolvable for our purposes.
			console.warn(
				`Resolved URL "${resolvedUrl.href}" has non-HTTP(S) protocol.`,
			);
		} catch (e) {
			// Catches errors from invalid imageUrl or invalid sourceUrl (when needed for relative paths).
		}

		// Return undefined if try/catch failed or protocol was not http/https.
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
