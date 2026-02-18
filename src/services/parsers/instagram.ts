import type { LinkEntry } from "../../../common/types";
import { networkRequest } from "../../utils/network-utils";
import { decodeAllEscapes } from "../text-utils";

/**
 * Instagram Parser
 *
 * PARSING STRATEGY:
 * 1. Fetch the full HTML of the Instagram post page with a mobile user-agent.
 * 2. Find all <script type="application/json"> tags within the HTML.
 * 3. Iterate through the JSON blobs, parse them, and identify the main data payload
 *    by looking for key markers (e.g., `xig_polaris_media`, `xdt_shortcode_media`).
 * 4. Recursively search the main data blob to robustly extract the highest-resolution
 *    image URL, caption, and user details.
 * 5. Fallback to parsing basic OpenGraph tags from the raw HTML if the JSON
 *    parsing fails.
 */
export class InstagramParser {
	/**
	 * Fetches content from the given Instagram URL and extracts all data in a single pass.
	 */
	async fetchContent(url: string): Promise<{
		content: string | Record<string, any>;
		type: "json" | "html";
		og_data: Record<string, string>;
	}> {
		try {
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
			const ogData = this.getOgData(htmlText);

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
							() => this.findValueByKey(jsonData, "xdt_shortcode_media"),
							() => this.findValueByKey(jsonData, "shortcode_media"),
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
								content: {
									...relevantData,
									og_data: ogData,
									raw_html: htmlText,
								},
								type: "json",
								og_data: ogData,
							};
						}
					} catch {
						// Ignore JSON parse errors for non-relevant scripts
					}
				}
			}

			return { content: htmlText, type: "html", og_data: ogData };
		} catch (fetchError) {
			console.error(`fetchContent error for ${url}:`, fetchError);
			throw fetchError instanceof Error
				? fetchError
				: new Error("Failed to fetch Instagram content");
		}
	}

	private getOgData(html: string): Record<string, string> {
		const ogData: Record<string, string> = {};
		const ogMatches = html.matchAll(
			/<meta\s+(?:property|name)="og:([^"]+)"\s+content="([^"]*)"/g,
		);
		for (const match of ogMatches) {
			if (match[1] && match[2]) {
				ogData[match[1]] = decodeAllEscapes(match[2]);
			}
		}

		if (!ogData.description) {
			const descMatch = html.match(
				/<meta\s+name="description"\s+content="([^"]*)"/i,
			);
			if (descMatch?.[1]) ogData.description = decodeAllEscapes(descMatch[1]);
		}

		if (!ogData.title) {
			const titleMatch = html.match(/<title[^>]*>(.*?)<\/title>/i);
			if (titleMatch?.[1]) ogData.title = decodeAllEscapes(titleMatch[1]);
		}

		return ogData;
	}

	private extractCaptionFromMeta(text: string | undefined): string | null {
		if (!text) return null;
		const quotedMatch = text.match(/.* on .*:\s+"(.*)"/s);
		if (quotedMatch?.[1]) return quotedMatch[1].trim();

		if (text.includes(" on Instagram: ")) {
			const parts = text.split(" on Instagram: ");
			if (parts.length > 1) return parts[1].replace(/^"|"$/g, "").trim();
		}

		if (text.includes(" likes, ") && text.includes(" comments - ")) return null;
		return text.trim();
	}

	private extractUsernameFromMeta(text: string | undefined): string | null {
		if (!text) return null;
		const titleMatch = text.match(/^(.*) on Instagram/i);
		if (titleMatch?.[1]) return titleMatch[1].trim();

		const descMatch = text.match(/ - (.*) on \w+ \d+, \d+/);
		if (descMatch?.[1]) return descMatch[1].trim();
		return null;
	}

	private _extractStringWithRegex(
		text: string,
		pattern: RegExp,
		groupIndex: number = 1,
	): string | undefined {
		const match = text.match(pattern);
		return match?.[groupIndex]
			? decodeAllEscapes(match[groupIndex])
			: undefined;
	}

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

	private extractAccessibilityCaption(
		html: string | undefined,
	): string | undefined {
		if (!html) return undefined;

		// 1. Try to find it in JSON strings within HTML
		const jsonMatch = html.match(
			/"accessibility_caption"\s*:\s*"((?:\\\\"|[^"])*)"/i,
		);
		if (jsonMatch?.[1]) return decodeAllEscapes(jsonMatch[1]);

		// 2. Try to find all img alt tags and aria-labels and pick the longest one
		const altMatches = html.matchAll(
			/(?:alt|aria-label)\s*=\s*["']([^"']+)["']/gi,
		);
		let bestAlt = "";
		for (const match of altMatches) {
			const alt = decodeAllEscapes(match[1]);
			if (
				alt.length > bestAlt.length &&
				!alt.toLowerCase().includes("profile picture") &&
				!alt.toLowerCase().includes("instagram post")
			) {
				bestAlt = alt;
			}
		}

		if (bestAlt.length > 20) return bestAlt;
		return undefined;
	}

	private extractTextPatterns(
		text: string | undefined,
		pattern: RegExp,
	): string[] {
		if (!text) return [];
		const matches = text.match(pattern) || [];
		return matches.map((match) => match.slice(1).trim());
	}

	private extractImageUrl(data: any): string | undefined {
		if (typeof data !== "object" || data === null) return undefined;

		const versions = this.findValueByKey(data, "image_versions2");
		const candidates = versions?.candidates || data.candidates;
		if (Array.isArray(candidates) && candidates.length > 0) {
			const best = [...candidates].sort((a, b) => {
				const resA = (a.width || 0) * (a.height || 0);
				const resB = (b.width || 0) * (b.height || 0);
				return resB - resA;
			})[0];
			if (best?.url) return best.url;
		}

		const resources = this.findValueByKey(data, "display_resources");
		if (Array.isArray(resources) && resources.length > 0) {
			const best = [...resources].sort((a, b) => {
				const resA = (a.config_width || 0) * (a.config_height || 0);
				const resB = (b.config_width || 0) * (b.config_height || 0);
				return resB - resA;
			})[0];
			if (best?.src) return best.src;
		}

		return (
			this.findValueByKey(data, "display_url") ||
			data.graphql?.shortcode_media?.display_url ||
			data.og_data?.image
		);
	}

	parseContent(
		content: string | Record<string, any>,
		type: "json" | "html",
		url?: string,
	): LinkEntry["details"] {
		let imgIndex = 0;
		if (url) {
			try {
				const u = new URL(url);
				const idx = u.searchParams.get("img_index");
				if (idx) imgIndex = Math.max(0, parseInt(idx, 10) - 1);
			} catch {
				// Fallback to default if URL is malformed or param is missing
			}
		}

		return type === "json"
			? this.parseJson(content as Record<string, any>, imgIndex)
			: this.parseHtml(content as string);
	}

	private parseJson(
		data: Record<string, any>,
		imgIndex = 0,
	): LinkEntry["details"] {
		const carouselMedia = this.findValueByKey(data, "carousel_media");
		let mediaItem = data;
		if (Array.isArray(carouselMedia) && carouselMedia.length > 0) {
			mediaItem = carouselMedia[imgIndex] || carouselMedia[0];
		}

		const accessibilityCaption = this._getFirstValidString([
			() => this.findValueByKey(mediaItem, "accessibility_caption"),
			() => {
				const ac = this.findValueByKey(data, "accessibility_caption");
				return typeof ac === "string" ? ac : ac?.text;
			},
			() => this.extractAccessibilityCaption(data.raw_html),
		]);

		const caption = this._getFirstValidString([
			() => this.findValueByKey(data, "caption")?.text,
			() => data.edge_media_to_caption?.edges?.[0]?.node?.text,
			() => this.extractCaptionFromMeta(data.og_data?.description),
			() => this.extractCaptionFromMeta(data.og_data?.title),
		]);

		const imageUrl =
			this.extractImageUrl(mediaItem) || this.extractImageUrl(data);

		const username = this._getFirstValidString([
			() => this.findValueByKey(data, "user")?.username,
			() => this.extractUsernameFromMeta(data.og_data?.title),
			() => this.extractUsernameFromMeta(data.og_data?.description),
			() => data.og_data?.site_name,
			() => data.owner?.username,
			() => this.findValueByKey(data, "username"),
		]);

		const location = this.findValueByKey(data, "location");
		const timestamp =
			this.findValueByKey(data, "taken_at_timestamp") ||
			this.findValueByKey(data, "taken_at");

		return {
			title: "Instagram Post",
			description: caption || accessibilityCaption || "",
			accessibility_caption: accessibilityCaption,
			image: imageUrl,
			hashtags: this.extractTextPatterns(caption, /#\w+/g),
			mentions: this.extractTextPatterns(caption, /@\w+/g),
			user: { username: username || "Instagram" },
			location_title: location?.name,
			location: location?.address
				? `${location.address}${location.city ? `, ${location.city}` : ""}`
				: location?.name,
			startDate: timestamp
				? new Date(timestamp * 1000).toISOString().split("T")[0]
				: undefined,
		};
	}

	private parseHtml(html: string): LinkEntry["details"] {
		const ogData = this.getOgData(html);
		const caption = this._getFirstValidString([
			() =>
				this._extractStringWithRegex(
					html,
					/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"((?:\\\\"|[^"])*)"/i,
				),
			() => this.extractCaptionFromMeta(ogData.description),
			() => this.extractCaptionFromMeta(ogData.title),
		]);

		const accessibilityCaption = this._getFirstValidString([
			() => this.extractAccessibilityCaption(html),
		]);

		const image = this._getFirstValidString([
			() =>
				this._extractStringWithRegex(html, /"display_url"\s*:\s*"([^"]+)"/i),
			() =>
				this._extractStringWithRegex(
					html,
					/"display_resources"\s*:\s*\[\s*{\s*"src"\s*:\s*"([^"]+)"/i,
				),
			() => ogData.image || "",
			() =>
				this._extractStringWithRegex(
					html,
					/<meta\s+property="og:image"\s+content="([^"]*)"/i,
				),
		]);

		const username = this._getFirstValidString([
			() => this.extractUsernameFromMeta(ogData.title),
			() => this.extractUsernameFromMeta(ogData.description),
			() => ogData.site_name,
		]);

		const timestampStr = this._extractStringWithRegex(
			html,
			/"taken_at_timestamp":\s*(\d+)/i,
		);
		const timestamp = timestampStr ? parseInt(timestampStr, 10) : undefined;

		const locationName = this._extractStringWithRegex(
			html,
			/"location":\s*{\s*"name":\s*"([^"]+)"/i,
		);

		return {
			title: "Instagram Post",
			description: caption || accessibilityCaption || "",
			accessibility_caption: accessibilityCaption,
			image,
			hashtags: this.extractTextPatterns(caption, /#\w+/g),
			mentions: this.extractTextPatterns(caption, /@\w+/g),
			user: { username: username || "Instagram" },
			location_title: locationName,
			startDate: timestamp
				? new Date(timestamp * 1000).toISOString().split("T")[0]
				: undefined,
		};
	}

	private _getFirstValidData<T>(
		getters: (() => T | null | undefined)[],
	): T | null {
		for (const getter of getters) {
			const value = getter();
			if (value !== null && value !== undefined) return value;
		}
		return null;
	}

	private _getFirstValidString(
		getters: (() => string | null | undefined)[],
	): string {
		for (const getter of getters) {
			const value = getter();
			if (typeof value === "string" && value.trim()) return value.trim();
		}
		return "";
	}
}
