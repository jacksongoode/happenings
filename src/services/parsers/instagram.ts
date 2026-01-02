/**
 * Instagram Parser
 *
 * PARSING STRATEGY:
 * 1. Fetch the full HTML of the Instagram post page with a mobile user-agent.
 * 2. Find all <script type="application/json"> tags within the HTML.
 * 3. Iterate through the JSON blobs, parse them, and identify the main data payload
 *    by looking for key markers (e.g., `xig_polaris_media`).
 * 4. Recursively search the main data blob to robustly extract the highest-resolution
 *    image URL, caption, and user details.
 * 5. Fallback to parsing basic OpenGraph tags from the raw HTML if the JSON
 *    parsing fails.
 */
import type { LinkEntry } from "../../../common/types";
import { networkRequest } from "../../utils/network-utils";
import { decodeAllEscapes } from "../text-utils";

/**
 * Implements the Parser interface for extracting data from Instagram posts.
 * Handles fetching content with appropriate headers and parsing HTML/JSON structures.
 */
export class InstagramParser {
	/**
	 * Fetches content from the given Instagram URL and extracts all data in a single pass.
	 * @param url The URL of the Instagram post to fetch.
	 * @returns A promise that resolves to an object containing the fetched content and its type ('json' or 'html').
	 */
	async fetchContent(url: string): Promise<{
		content: string | Record<string, any>;
		type: "json" | "html";
		og_data: Record<string, string>;
	}> {
		try {
			// Instagram is extremely sensitive to User-Agents.
			// Using a specific mobile UA often yields the best JSON-LD/script data.
			const response = await networkRequest(url, {
				headers: {
					"User-Agent":
						"Mozilla/5.0 (iPhone; CPU iPhone OS 14_7_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1.2 Mobile/15E148 Safari/604.1",
					Accept:
						"text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
					"Cache-Control": "no-cache",
					"Upgrade-Insecure-Requests": "1",
				},
			});

			if (!response.ok) {
				throw new Error(
					`Failed to fetch from Instagram. Status: ${response.status}`,
				);
			}

			const htmlText = await response.text();

			// Extract OG Data from HTML (always useful as fallback)
			const ogData: Record<string, string> = {};
			const ogMatches = htmlText.matchAll(
				/<meta\s+(?:property|name)="og:([^"]+)"\s+content="([^"]*)"/g,
			);
			for (const match of ogMatches) {
				if (match[1] && match[2]) {
					ogData[match[1]] = decodeAllEscapes(match[2]);
				}
			}
			// Also capture generic description if og:description is missing
			if (!ogData.description) {
				const descMatch = htmlText.match(
					/<meta\s+name="description"\s+content="([^"]*)"/i,
				);
				if (descMatch?.[1]) {
					ogData.description = decodeAllEscapes(descMatch[1]);
				}
			}

			// New strategy: find all JSON blobs and inspect them.
			const matches = htmlText.matchAll(
				/<script type="application\/json"[^>]*>(.*?)<\/script>/g,
			);

			for (const match of matches) {
				if (match[1]) {
					try {
						const jsonData = JSON.parse(match[1]);
						const relevantData = this._getFirstValidData([
							() =>
								this.findValueByKey(
									jsonData,
									"xdt_api__v1__media__shortcode__web_info",
								)?.items?.[0],
							() => this.findValueByKey(jsonData, "xig_polaris_media"),
							() => {
								const items = this.findValueByKey(jsonData, "items");
								return Array.isArray(items) && items[0]?.media_type
									? items[0]
									: null;
							},
						]);

						if (relevantData) {
							return {
								// Ensure og_data is included in the JSON payload so parseJson can find it
								content: { ...relevantData, og_data: ogData },
								type: "json",
								og_data: ogData,
							};
						}
					} catch (_jsonParseError) {
						// Not a JSON we are interested in, just ignore.
					}
				}
			}

			// Fallback to returning the raw HTML if no suitable JSON blob is found
			return { content: htmlText, type: "html", og_data: ogData };
		} catch (fetchError) {
			console.error(`fetchContent error for ${url}:`, fetchError);
			throw fetchError instanceof Error
				? fetchError
				: new Error("Failed to fetch Instagram content");
		}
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
	 * Recursively searches for a key within a nested object or array and returns its value.
	 * @param obj The object or array to search.
	 * @param key The key to search for.
	 * @returns The value associated with the key if found, otherwise null.
	 */
	private findValueByKey(obj: any, key: string): any | null {
		if (obj === null || typeof obj !== "object") return null;

		if (key in obj) return obj[key];

		if (Array.isArray(obj)) {
			for (const item of obj) {
				const result = this.findValueByKey(item, key);
				if (result !== null) return result;
			}
		} else {
			for (const prop in obj) {
				if (Object.hasOwn(obj, prop)) {
					const value = obj[prop];
					if (typeof value === "object") {
						const result = this.findValueByKey(value, key);
						if (result !== null) return result;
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
	 * Extracts an image URL from various possible locations within a data object or string.
	 * Checks common properties like 'image', 'og_data.image', 'display_url', etc.
	 * @param {any} data - The data object or string to search for an image URL.
	 * @returns {string | undefined} The image URL if found, otherwise undefined.
	 */
	private extractImageUrl(data: any): string | undefined {
		if (typeof data !== "object" || data === null) return undefined;

		return (
			this.findValueByKey(data, "image_versions2")?.candidates?.[0]?.url ||
			this.findValueByKey(data, "display_url") ||
			data.graphql?.shortcode_media?.display_url ||
			data.og_data?.image
		);
	}

	/**
	 * Parse content that has already been fetched, avoiding duplicate fetching.
	 * @param {string | Record<string, any>} content - The already-fetched content.
	 * @param {"json" | "html"} type - The content type.
	 * @returns {LinkEntry["details"]} The parsed LinkEntry details.
	 */
	parseContent(
		content: string | Record<string, any>,
		type: "json" | "html",
	): LinkEntry["details"] {
		const parsed =
			type === "json"
				? this.parseJson(content as Record<string, any>)
				: this.parseHtml(content as string);

		return parsed;
	}

	/**
	 * Parses JSON data extracted from an Instagram post into LinkEntry details.
	 * @param {Record<string, any>} data - The JSON data object.
	 * @returns {LinkEntry["details"]} The parsed LinkEntry details.
	 */
	private parseJson(data: Record<string, any>): LinkEntry["details"] {
		// Prioritize accessibility caption from carousel_media or top-level 'accessibility_caption'
		const accessibilityCaption = this._getFirstValidString([
			() =>
				(this.findValueByKey(data, "carousel_media") as any[])?.find(
					(item) =>
						typeof this.findValueByKey(item, "accessibility_caption") ===
							"string" &&
						this.findValueByKey(item, "accessibility_caption").trim(),
				)?.accessibility_caption,
			() => {
				const ac = this.findValueByKey(data, "accessibility_caption");
				return typeof ac === "string" ? ac : ac?.text;
			},
		]);

		const caption = this._getFirstValidString([
			() => this.findValueByKey(data, "caption")?.text,
			() => data.edge_media_to_caption?.edges?.[0]?.node?.text,
			// Use og:description as a fallback for the main caption, but filter out generic 'likes, comments' strings.
			() => {
				const ogDesc = data.og_data?.description || "";
				if (
					ogDesc &&
					!ogDesc.includes("likes,") &&
					!ogDesc.includes("comments -")
				) {
					return ogDesc;
				}
				return null;
			},
			// Also check og:title for caption if it contains relevant text
			() => {
				const ogTitle = data.og_data?.title || "";
				if (ogTitle.includes(" on Instagram: ")) {
					const content = ogTitle.split(" on Instagram: ")[1] || "";
					return content.replace(/^"|"$/g, "").trim();
				}
				return null;
			},
		]);

		const imageUrl = this.extractImageUrl(data);

		const username = this._getFirstValidString([
			() => this.findValueByKey(data, "user")?.username,
			() => data.og_data?.site_name,
			() => data.owner?.username,
			() => this.findValueByKey(data, "username"),
		]);

		return {
			title: "Instagram Post",
			description: caption || accessibilityCaption || "",
			accessibility_caption: accessibilityCaption,
			image: imageUrl,
			hashtags: this.extractTextPatterns(caption, /#\w+/g),
			mentions: this.extractTextPatterns(caption, /@\w+/g),
			user: { username: username || "Instagram" },
		};
	}

	/**
	 * Iterates through an array of getter functions and returns the first valid,
	 * non-null/undefined data found.
	 * @param {(() => T | null | undefined)[]} getters - Array of getter functions.
	 * @returns {T | null} The first valid data found, or null.
	 */
	private _getFirstValidData<T>(
		getters: (() => T | null | undefined)[],
	): T | null {
		for (const getter of getters) {
			const value = getter();
			if (value !== null && value !== undefined) {
				return value;
			}
		}
		return null;
	}

	/**
	 * Iterates through an array of getter functions and returns the first valid,
	 * non-empty string found.
	 * @param {(() => string | null | undefined)[]} getters - Array of getter functions.
	 * @returns {string} The first valid string found, or an empty string.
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
	 * @param {string} html - The raw HTML string.
	 * @returns {LinkEntry["details"]} The parsed LinkEntry details.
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
			// Try to extract from a prominent img alt tag. Prioritize longer, more descriptive alt texts.
			() =>
				this._extractStringWithRegex(
					html,
					/<img[^>]+alt="([^"]{20,})"/i, // Look for longer alt text (min 20 chars)
				),
			() =>
				this._extractStringWithRegex(
					html,
					/<img[^>]+alt="([^"]+)"/i, // Generic alt text fallback
				),
			// Fallback: try to find the JSON key pattern in the raw HTML text (e.g. inside a script tag)
			() =>
				this._extractStringWithRegex(
					html,
					/"accessibility_caption":\s*"((?:\\\\"|[^"])*)"/i,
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
			hashtags: this.extractTextPatterns(caption, /#\w+/g),
			mentions: this.extractTextPatterns(caption, /@\w+/g),
		};
	}
}
