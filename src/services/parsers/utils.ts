import type { EntryDetails } from "../../../common/types";
import { parseIsoDateTime } from "../../../common/utils/datetime";
import { decodeAllEscapes } from "../../utils/text";

/** Extract Open Graph metadata from HTML. */
export function getOgData(html: string): Record<string, string> {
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

/** Recursively search an object for a key and return its value. */
export function findValueByKey(obj: any, key: string): any | null {
	if (obj === null || typeof obj !== "object") return null;
	if (key in obj) return obj[key];
	if (Array.isArray(obj)) {
		for (const item of obj) {
			const result = findValueByKey(item, key);
			if (result !== null) return result;
		}
	} else {
		for (const prop in obj) {
			if (Object.hasOwn(obj, prop)) {
				const value = obj[prop];
				if (typeof value === "object") {
					const result = findValueByKey(value, key);
					if (result !== null) return result;
				}
			}
		}
	}
	return null;
}

/** Extract all JSON-LD structured data objects from HTML. */
export function extractJsonLd(html: string): any[] {
	const results: any[] = [];
	const matches = html.matchAll(
		/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
	);
	for (const match of matches) {
		if (match[1]) {
			try {
				const data = JSON.parse(match[1].trim());
				if (Array.isArray(data)) {
					results.push(...data);
				} else {
					results.push(data);
				}
			} catch {
				// Ignore malformed JSON-LD
			}
		}
	}
	return results;
}

/** Find the first JSON-LD object matching a given @type (or subtype containing the word). */
export function findJsonLdByType(html: string, type: string): any | null {
	return (
		extractJsonLd(html).find((item) => {
			const t = item?.["@type"];
			return (
				t === type ||
				(typeof t === "string" && t.toLowerCase().includes(type.toLowerCase()))
			);
		}) ?? null
	);
}

/** Try getters in order until one returns a non-null / non-undefined value. */
export function firstValid<T>(
	getters: (() => T | null | undefined)[],
): T | null {
	for (const getter of getters) {
		const value = getter();
		if (value !== null && value !== undefined) return value;
	}
	return null;
}

/** Try string getters in order until one returns a non-empty string. */
export function firstString(
	getters: (() => string | null | undefined)[],
): string {
	for (const getter of getters) {
		const value = getter();
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return "";
}

/** Extract regex capture groups from text. */
export function extractTextPatterns(
	text: string | undefined,
	pattern: RegExp,
): string[] {
	if (!text) return [];
	const matches = text.match(pattern) || [];
	return matches.map((match) => match.slice(1).trim());
}

/** Extract a string using a regex pattern. */
export function extractString(
	text: string,
	pattern: RegExp,
	groupIndex: number = 1,
): string | undefined {
	const match = text.match(pattern);
	return match?.[groupIndex] ? decodeAllEscapes(match[groupIndex]) : undefined;
}

/** Map a schema.org Event object to EntryDetails. */
export function fromSchemaEvent(event: any): EntryDetails | null {
	if (!event) return null;
	const loc = event.location ?? {};
	const addr = typeof loc.address === "object" ? loc.address : {};
	const startIso = event.startDate;
	const endIso = event.endDate;
	const { date: startDate, time: startTime } = parseIsoDateTime(startIso);
	const { date: endDate, time: endTime } = parseIsoDateTime(endIso);
	const location =
		[
			addr.streetAddress,
			addr.addressLocality,
			addr.addressRegion,
			addr.postalCode,
			addr.addressCountry,
		]
			.filter(Boolean)
			.join(", ") ||
		loc.name ||
		(typeof loc.address === "string" ? loc.address : undefined);
	const price = event.offers?.price
		? `${event.offers.priceCurrency || "$"}${event.offers.price}`
		: undefined;

	// Schema.org image can be a string, ImageObject, or an array of either.
	const rawImage = Array.isArray(event.image) ? event.image[0] : event.image;
	const imageUrl = typeof rawImage === "string" ? rawImage : rawImage?.url;

	return {
		title: event.name,
		description: event.description,
		location_title: loc.name,
		location,
		image: imageUrl,
		organizer: event.organizer?.name,
		price,
		startDate,
		endDate,
		startTime,
		endTime,
		time: [startTime, endTime].filter(Boolean).join(" - ") || undefined,
		sortDateTime: startIso,
		isPhysicalLocation: loc["@type"] === "Place",
		url: event.url,
	};
}

/** Extract image URL from common nested structures. */
export function extractImageUrl(data: any): string | undefined {
	if (typeof data !== "object" || data === null) return undefined;

	const versions = findValueByKey(data, "image_versions2");
	const candidates = versions?.candidates || data.candidates;
	if (Array.isArray(candidates) && candidates.length > 0) {
		const best = [...candidates].sort((a, b) => {
			const resA = (a.width || 0) * (a.height || 0);
			const resB = (b.width || 0) * (b.height || 0);
			return resB - resA;
		})[0];
		if (best?.url) return best.url;
	}

	const resources = findValueByKey(data, "display_resources");
	if (Array.isArray(resources) && resources.length > 0) {
		const best = [...resources].sort((a, b) => {
			const resA = (a.config_width || 0) * (a.config_height || 0);
			const resB = (b.config_width || 0) * (b.config_height || 0);
			return resB - resA;
		})[0];
		if (best?.src) return best.src;
	}

	return (
		findValueByKey(data, "display_url") ||
		data.graphql?.shortcode_media?.display_url ||
		data.og_data?.image
	);
}
