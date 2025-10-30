/**
 * OPTIMIZED Instagram Parser - Single-Pass Architecture
 *
 * PARSING STRATEGY:
 * 1. PRIMARY: HTMLRewriter (efficient DOM parsing) extracts:
 *    - OpenGraph metadata (og:image, og:description, etc.)
 *    - JSON-LD structured data from <script type="application/ld+json">
 *    - Application data from <script type="application/json">
 *    - Accessibility captions from <img alt="...">
 *    - Post captions from parsed script content
 *
 * 2. FALLBACK: Raw HTML regex parsing (only if HTMLRewriter fails completely)
 *    - Simple regex patterns for basic data extraction
 *
 * EFFICIENCY: Single-pass HTMLRewriter eliminates redundant HTML parsing.
 * CLARITY: Clear separation between primary extraction and fallback methods.
 */
import type { LinkEntry } from "../../../common/types";
import { decodeAllEscapes } from "../text-utils";

/**
 * Implements the Parser interface for extracting data from Instagram posts.
 * Handles fetching content with appropriate headers and parsing HTML/JSON structures.
 */
export class InstagramParser {
	private static readonly DEFAULT_REQUEST_RETRIES = 3;
	private static readonly INITIAL_REQUEST_DELAY_MS = 1000;

	private readonly headers = {
		"User-Agent":
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
		Accept:
			"text/html,application/json,application/xhtml+xml;q=0.9,image/webp,*/*;q=0.8",
		"Accept-Language": "en-US,en;q=0.5",
		"Accept-Encoding": "gzip, deflate, br",
		Connection: "keep-alive",
		"Cache-Control": "no-cache",
	};

	/**
	 * Fetches content from the given Instagram URL and extracts all data in a single pass.
	 * Uses HTMLRewriter for efficient DOM parsing, with minimal regex fallbacks only when needed.
	 * @param url The URL of the Instagram post to fetch.
	 * @returns A promise that resolves to an object containing the fetched content and its type ('json' or 'html').
	 */
	async fetchContent(
		url: string,
	): Promise<{ content: string | Record<string, any>; type: "json" | "html" }> {
		let response: Response;

		try {
			// Try mobile user-agent first, fallback to desktop
			response = await this.requestWithBackoff(
				url,
				{
					headers: {
						...this.headers,
						"User-Agent":
							"Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1",
						"sec-ch-ua-mobile": "?1",
					},
				},
				2,
			);

			if (!response.ok) {
				response = await this.requestWithBackoff(
					url,
					{ headers: this.headers },
					2,
				);
				if (!response.ok) {
					console.error(
						`All fetch attempts failed for ${url}. Status: ${response.status}`,
					);
					throw new Error(
						`Failed to fetch from Instagram after retries. Status: ${response.status}`,
					);
				}
			}

			// Single-pass extraction using HTMLRewriter
			const extractedData = await this.extractAllDataWithHtmlRewriter(response);

			// Return structured data if we extracted meaningful content, otherwise raw HTML
			const hasStructuredData = this.hasStructuredData(extractedData);
			if (hasStructuredData) {
				return { content: extractedData, type: "json" };
			}

			// Fallback: return raw HTML for regex-based parsing
			const htmlText = await response.clone().text();
			return { content: htmlText, type: "html" };
		} catch (error) {
			console.error(`fetchContent error for ${url}:`, error);
			throw error instanceof Error
				? error
				: new Error("Failed to fetch Instagram content");
		}
	}

	/**
	 * Single-pass data extraction using HTMLRewriter.
	 * Extracts OpenGraph metadata, JSON data from scripts, accessibility captions, and post captions.
	 * This is the primary extraction method - efficient and comprehensive.
	 */
	private async extractAllDataWithHtmlRewriter(
		response: Response,
	): Promise<Record<string, any>> {
		const ogData: Record<string, string> = {};
		let jsonLdContent: string | null = null;
		let scriptContent: string | null = null;
		let accessibilityCaption: string | undefined;

		const rewriter = new HTMLRewriter()
			.on('meta[property^="og:"]', {
				element: (el) => {
					const rawProperty = el.getAttribute("property");
					const content = el.getAttribute("content");
					if (typeof rawProperty === "string" && content) {
						const propertyName = rawProperty.substring(3);
						ogData[propertyName] = decodeAllEscapes(content);
					}
				},
			})
			.on('script[type="application/ld+json"]', {
				text: (textChunk) => {
					jsonLdContent = (jsonLdContent || "") + textChunk.text;
				},
			})
			.on('script[type="application/json"]', {
				text: (textChunk) => {
					scriptContent = (scriptContent || "") + textChunk.text;
				},
			})
			.on("img[alt]", {
				element: (el) => {
					const alt = el.getAttribute("alt");
					if (alt && alt.length > 20) {
						accessibilityCaption = decodeAllEscapes(alt);
					}
				},
			});

		await rewriter.transform(response).text();

		// Parse extracted content
		let parsedJsonData: Record<string, any> | null = null;
		let postCaption: string | undefined;

		// Parse JSON-LD if found
		if (jsonLdContent) {
			try {
				parsedJsonData = JSON.parse(decodeAllEscapes(jsonLdContent));
			} catch (e) {
				console.warn("Failed to parse JSON-LD content:", e);
			}
		}

		// Extract post caption and accessibility caption from script content
		if (scriptContent) {
			const scriptResult = this.extractCaptionsFromScript(scriptContent);
			postCaption = scriptResult.postCaption;
			// Prioritize script accessibility caption over img alt text
			accessibilityCaption =
				scriptResult.accessibilityCaption || accessibilityCaption;
		}

		// Consolidate all extracted data
		return {
			...(parsedJsonData || {}),
			og_data: ogData,
			direct_accessibility_caption:
				parsedJsonData?.accessibility_caption || accessibilityCaption,
			post_caption: postCaption || ogData?.description,
			extracted_from: "htmlrewriter",
		};
	}

	/**
	 * Extracts both post caption AND accessibility caption from script content.
	 * Tries JSON parsing first, falls back to regex if needed.
	 */
	private extractCaptionsFromScript(scriptContent: string): {
		postCaption?: string;
		accessibilityCaption?: string;
	} {
		try {
			const scriptData = JSON.parse(decodeAllEscapes(scriptContent));
			const accessibilityCaption = this.findInObject(
				scriptData,
				"accessibility_caption",
			);
			return {
				postCaption:
					this.findInObject(scriptData, "text") ||
					scriptData.edge_media_to_caption?.edges?.[0]?.node?.text,
				accessibilityCaption: accessibilityCaption || undefined,
			};
		} catch (_e) {
			// Fallback: regex extraction on script content only
			const postCaption = this._extractStringWithRegex(
				scriptContent,
				/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"((?:\\\\"|[^"])*)"/i,
			);
			const accessibilityCaption = this._extractStringWithRegex(
				scriptContent,
				/"accessibility_caption":"((?:\\\\"|[^"])*)"/,
			);

			return {
				postCaption: postCaption ? decodeAllEscapes(postCaption) : undefined,
				accessibilityCaption: accessibilityCaption
					? decodeAllEscapes(accessibilityCaption)
					: undefined,
			};
		}
	}

	/**
	 * Determines if the extracted data contains meaningful structured content.
	 */
	private hasStructuredData(data: Record<string, any>): boolean {
		const hasMeaningfulContent = Object.keys(data).some(
			(key) =>
				key !== "extracted_from" &&
				data[key] !== undefined &&
				data[key] !== null &&
				(typeof data[key] !== "object" || Object.keys(data[key]).length > 0),
		);

		const hasOgData = data.og_data && Object.keys(data.og_data).length > 0;
		return hasMeaningfulContent || hasOgData;
	}

	/**
	 * Makes an HTTP request with exponential backoff.
	 * @param url The URL to request.
	 * @param options The request options.
	 * @param retries The number of times to retry the request.
	 * @returns A promise that resolves to the Response object.
	 */
	private async requestWithBackoff(
		url: string,
		options: RequestInit,
		retries = InstagramParser.DEFAULT_REQUEST_RETRIES,
	): Promise<Response> {
		let lastError: unknown;
		let delay = InstagramParser.INITIAL_REQUEST_DELAY_MS;
		for (let attempt = 0; attempt < retries; attempt++) {
			try {
				return await fetch(url, options);
			} catch (error) {
				lastError = error;
				console.warn(
					`requestWithBackoff: Attempt ${attempt + 1} for ${url} failed, retrying in ${delay}ms. Error:`,
					error,
				);
				await new Promise((resolve) => setTimeout(resolve, delay));
				delay *= 2;
			}
		}
		console.error(
			`requestWithBackoff: All retries failed for ${url}. Last error:`,
			lastError,
		);
		throw lastError;
	}

	/**
	 * Helper method to extract a string using a regex, optionally decode it.
	 * @param text The text to search.
	 * @param pattern The regular expression to match.
	 * @param groupIndex The capture group index to extract (default is 1).
	 * @param applyDecode Whether to apply decodeAllEscapes (default is true).
	 * @returns The extracted (and optionally decoded) string, or undefined if no match.
	 */
	private _extractStringWithRegex(
		text: string,
		pattern: RegExp,
		groupIndex: number = 1,
		applyDecode: boolean = true,
	): string | undefined {
		const match = text.match(pattern);
		if (match?.[groupIndex]) {
			return applyDecode
				? decodeAllEscapes(match[groupIndex])
				: match[groupIndex];
		}
		return undefined;
	}

	/**
	 * Recursively searches for a key within a nested object or array and returns its string value.
	 * @param obj The object or array to search.
	 * @param key The key to search for.
	 * @returns The string value associated with the key if found, otherwise null.
	 */
	private findInObject(obj: any, key: string): string | null {
		if (!obj) return null;
		if (obj[key] && typeof obj[key] === "string") return obj[key];
		if (Array.isArray(obj)) {
			for (const item of obj) {
				const result = this.findInObject(item, key);
				if (result) return result;
			}
		} else if (typeof obj === "object") {
			for (const prop in obj) {
				if (Object.hasOwn(obj, prop)) {
					if (prop === key && typeof obj[prop] === "string") return obj[prop];
					if (typeof obj[prop] === "object") {
						const result = this.findInObject(obj[prop], key);
						if (result) return result;
					}
				}
			}
		}
		return null;
	}

	/**
	 * Generic text pattern extractor - abstracts hashtags, mentions, and other social media patterns.
	 * @param text The text to extract patterns from.
	 * @param pattern The regex pattern to match.
	 * @param stripPrefix Whether to remove the first character (e.g., # or @).
	 * @returns An array of extracted strings.
	 */
	private extractTextPatterns(
		text: string,
		pattern: RegExp,
		stripPrefix: boolean = true,
	): string[] {
		if (!text) return [];
		const matches = text.match(pattern) || [];
		return matches.map((match) =>
			stripPrefix ? match.slice(1).trim() : match.trim(),
		);
	}

	/**
	 * Extracts hashtags (e.g., #example) from a given text string.
	 * @param text The text to extract hashtags from.
	 * @returns An array of hashtags (without the # symbol).
	 */
	private extractHashtags(text: string): string[] {
		return this.extractTextPatterns(text, /#\w+/g);
	}

	/**
	 * Extracts mentions (e.g., @username) from a given text string.
	 * @param text The text to extract mentions from.
	 * @returns An array of mentions (without the @ symbol).
	 */
	private extractMentions(text: string): string[] {
		return this.extractTextPatterns(text, /@\w+/g);
	}

	/**
	 * Extracts an image URL from various possible locations within a data object or string.
	 * It checks common properties like 'image', 'og_data.image', 'display_url', etc.
	 * @param data The data object or string to search for an image URL.
	 * @returns The image URL if found, otherwise undefined.
	 */
	private extractImageUrl(data: any): string | undefined {
		if (!data) return undefined;

		if (typeof data === "object" && data !== null) {
			return this._getFirstValidString([
				() => data.image,
				() => data.og_data?.image,
				() => data.display_url,
				() => data.media?.[0]?.url,
				() => data.image_versions2?.candidates?.[0]?.url,
				() => data.graphql?.shortcode_media?.display_url,
			]);
		}

		if (typeof data === "string") {
			return this._extractStringWithRegex(
				data,
				/https:\/\/scontent[^"'\s]+/,
				0,
				false,
			);
		}
		return undefined;
	}

	/**
	 * Parse content that has already been fetched, avoiding duplicate fetching.
	 * @param content The already-fetched content.
	 * @param type The content type ('json' or 'html').
	 * @returns The parsed LinkEntry details.
	 */
	parseContent(
		content: string | Record<string, any>,
		type: "json" | "html",
	): LinkEntry["details"] {
		return type === "json"
			? this.parseJson(content as Record<string, any>)
			: this.parseHtml(content as string);
	}

	/**
	 * Parses JSON data extracted from an Instagram post into LinkEntry details.
	 * @param data The JSON data object.
	 * @returns The parsed LinkEntry details.
	 */
	private parseJson(data: Record<string, any>): LinkEntry["details"] {
		const caption = this._getFirstValidString([
			() => {
				const ogTitle = data.og_data?.title || "";
				if (ogTitle.includes(" on Instagram: ")) {
					const content = ogTitle.split(" on Instagram: ")[1] || "";
					return content.replace(/^"|"$/g, "").trim();
				}
				return null;
			},
			() => data.post_caption,
			() => data.direct_accessibility_caption,
			() => this.findInObject(data, "caption"),
			() => data.edge_media_to_caption?.edges?.[0]?.node?.text,
		]);

		const accessibilityCaption = this._getFirstValidString([
			() => data.direct_accessibility_caption,
			() => this.findInObject(data, "accessibility_caption"),
		]);

		const imageUrl = this.extractImageUrl(data);

		const username = this._getFirstValidString([
			() => data.og_data?.site_name,
			() => this.findInObject(data, "username"),
			() => data.owner?.username,
			() => data.user?.username,
		]);

		return {
			title: "Instagram Post",
			description: caption || accessibilityCaption || "",
			accessibility_caption: accessibilityCaption,
			image: imageUrl,
			hashtags: this.extractHashtags(caption),
			mentions: this.extractMentions(caption),
			user: username ? { username } : undefined,
		};
	}

	/**
	 * Iterates through an array of getter functions and returns the first valid,
	 * non-empty string found.
	 */
	private _getFirstValidString(
		getters: (() => string | null | undefined)[],
	): string {
		for (const getter of getters) {
			const value = getter();
			if (typeof value === "string" && value.trim()) {
				return value.trim();
			}
		}
		return "";
	}

	/**
	 * Parses HTML content from an Instagram post into LinkEntry details.
	 * This is typically a fallback if structured JSON data is not available.
	 * Uses simple regex patterns for basic extraction.
	 * @param html The HTML string.
	 * @returns The parsed LinkEntry details.
	 */
	private parseHtml(html: string): LinkEntry["details"] {
		const caption = this._getFirstValidString([
			() =>
				this._extractStringWithRegex(
					html,
					/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"((?:\\\\"|[^"])*)"/i,
				),
		]);

		const accessibilityCaption = this._getFirstValidString([
			() =>
				this._extractStringWithRegex(
					html,
					/"accessibility_caption":"((?:\\\\"|[^"])*)"/,
				),
		]);

		const image = this._getFirstValidString([
			() =>
				this._extractStringWithRegex(
					html,
					/<meta\s+property="og:image"\s+content="([^"]*)"/i,
				),
		]);

		return {
			title: "Instagram Post",
			description: caption || accessibilityCaption || "",
			accessibility_caption: accessibilityCaption,
			image,
			hashtags: this.extractHashtags(caption),
			mentions: this.extractMentions(caption),
		};
	}
}
