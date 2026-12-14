import type { LinkEntry } from "../../../common/types";
import { networkRequest, relayFetch } from "../../utils/network";
import { decodeAllEscapes } from "../../utils/text";
import {
	extractImageUrl,
	extractString,
	extractTextPatterns,
	findValueByKey,
	firstString,
	firstValid,
	getOgData,
} from "./utils";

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
	async fetchContent(
		url: string,
		relayApiKey?: string,
	): Promise<{
		content: string | Record<string, any>;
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

			let htmlText = await response.text();
			// Workers egress is sometimes served a logged-out shell without the post; relay it.
			if (!getOgData(htmlText).description)
				htmlText = (await relayFetch(url, relayApiKey)) || htmlText;
			const ogData = getOgData(htmlText);

			const matches = htmlText.matchAll(
				/<script type="application\/json"[^>]*>(.*?)<\/script>/g,
			);
			for (const match of matches) {
				if (match[1]) {
					try {
						const jsonData = JSON.parse(match[1]);
						const relevantData = firstValid([
							() =>
								findValueByKey(
									jsonData,
									"xdt_api__v1__media__shortcode__web_info",
								)?.items?.[0],
							() => findValueByKey(jsonData, "xdt_shortcode_media"),
							() => findValueByKey(jsonData, "shortcode_media"),
							() => findValueByKey(jsonData, "xig_polaris_media"),
							() => {
								const items = findValueByKey(jsonData, "items");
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
								og_data: ogData,
							};
						}
					} catch {
						// Ignore JSON parse errors for non-relevant scripts
					}
				}
			}

			return { content: htmlText, og_data: ogData };
		} catch (fetchError) {
			console.error(`fetchContent error for ${url}:`, fetchError);
			throw fetchError instanceof Error
				? fetchError
				: new Error("Failed to fetch Instagram content");
		}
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

	parseContent(
		content: string | Record<string, any>,
		url?: string,
	): LinkEntry["details"] {
		let imgIndex = 0;
		if (url) {
			try {
				const idx = new URL(url).searchParams.get("img_index");
				if (idx) imgIndex = Math.max(0, parseInt(idx, 10) - 1);
			} catch {
				// Fallback to default if URL is malformed or param is missing
			}
		}

		// Normalize both fetch shapes (structured JSON blob vs. raw HTML) into a
		// single object carrying whatever sources are available, then run one
		// per-field fallback pipeline over them.
		const data: Record<string, any> =
			typeof content === "string"
				? { raw_html: content, og_data: getOgData(content) }
				: content;
		return this.parse(data, imgIndex);
	}

	/**
	 * Single extraction pipeline. Each field tries its sources in priority order —
	 * structured JSON keys, then OpenGraph meta, then raw-HTML regex — and stops at
	 * the first hit. Missing sources simply yield null and fall through.
	 */
	private parse(data: Record<string, any>, imgIndex = 0): LinkEntry["details"] {
		const html: string = typeof data.raw_html === "string" ? data.raw_html : "";
		const og = data.og_data ?? {};

		const carouselMedia = findValueByKey(data, "carousel_media");
		const mediaItem =
			Array.isArray(carouselMedia) && carouselMedia.length > 0
				? carouselMedia[imgIndex] || carouselMedia[0]
				: data;

		const accessibilityCaption = firstString([
			() => findValueByKey(mediaItem, "accessibility_caption"),
			() => {
				const ac = findValueByKey(data, "accessibility_caption");
				return typeof ac === "string" ? ac : ac?.text;
			},
			() => this.extractAccessibilityCaption(html),
		]);

		const caption = firstString([
			() => findValueByKey(data, "caption")?.text,
			() => data.edge_media_to_caption?.edges?.[0]?.node?.text,
			() =>
				extractString(
					html,
					/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"((?:\\\\"|[^"])*)"/i,
				),
			() => this.extractCaptionFromMeta(og.description),
			() => this.extractCaptionFromMeta(og.title),
		]);

		const image =
			firstString([
				() => extractImageUrl(mediaItem),
				() => extractImageUrl(data),
				() => extractString(html, /"display_url"\s*:\s*"([^"]+)"/i),
				() =>
					extractString(
						html,
						/"display_resources"\s*:\s*\[\s*{\s*"src"\s*:\s*"([^"]+)"/i,
					),
				() => og.image,
				() =>
					extractString(
						html,
						/<meta\s+property="og:image"\s+content="([^"]*)"/i,
					),
			]) || undefined;

		const username = firstString([
			() => findValueByKey(data, "user")?.username,
			() => this.extractUsernameFromMeta(og.title),
			() => this.extractUsernameFromMeta(og.description),
			() => og.site_name,
			() => data.owner?.username,
			() => findValueByKey(data, "username"),
		]);

		const icon = firstString([
			() => findValueByKey(mediaItem, "user")?.profile_pic_url,
			() => findValueByKey(data, "user")?.profile_pic_url,
			() => data.owner?.profile_pic_url,
			() => extractString(html, /"profile_pic_url"\s*:\s*"([^"]+)"/i),
		]);

		const loc = findValueByKey(data, "location");
		const locationTitle =
			loc?.name ||
			extractString(html, /"location":\s*{\s*"name":\s*"([^"]+)"/i);

		const tsRaw =
			findValueByKey(data, "taken_at_timestamp") ||
			findValueByKey(data, "taken_at") ||
			extractString(html, /"taken_at_timestamp":\s*(\d+)/i);
		const timestamp = tsRaw ? Number(tsRaw) : undefined;

		return {
			title: "Instagram Post",
			description: caption || accessibilityCaption || "",
			accessibility_caption: accessibilityCaption,
			image,
			icon: icon || undefined,
			hashtags: extractTextPatterns(caption, /#\w+/g),
			mentions: extractTextPatterns(caption, /@\w+/g),
			user: { username: username || "Instagram" },
			location_title: locationTitle || undefined,
			location: loc?.address
				? `${loc.address}${loc.city ? `, ${loc.city}` : ""}`
				: loc?.name,
			startDate: timestamp
				? new Date(timestamp * 1000).toISOString().split("T")[0]
				: undefined,
		};
	}
}
