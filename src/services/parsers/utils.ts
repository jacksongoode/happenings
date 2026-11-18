import type { EntryDetails } from "../../../common/types";
import { parseIsoDateTime } from "../../../common/utils/datetime";
import { safeJsonParse } from "../../../common/utils/url";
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

/** JSON a framework embedded for hydration: JSON script tags and Next.js RSC rows. */
export function hydrationBlobs(html: string): any[] {
	const flight = [
		...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g),
	]
		.map((m) => safeJsonParse<string>(m[1]) ?? "")
		.join("");
	return [
		...[
			...html.matchAll(
				/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi,
			),
		].map((m) => m[1]),
		...flight.split("\n").map((l) => l.match(/^[0-9a-f]+:([[{].*)$/)?.[1]),
	]
		.map((s) => safeJsonParse(s))
		.filter(Boolean);
}

const isDateLike = (v: unknown) =>
	typeof v === "string" ? /^\d{4}-\d{2}-\d{2}/.test(v) : (v as number) > 1e9;

/** 0 unless the object has a string title and a date-like start; +1 per venue/description key. */
function eventScore(o: Record<string, any>): number {
	const keys = Object.keys(o).filter((k) => o[k] != null && o[k] !== "");
	const has = (re: RegExp, valid: (v: unknown) => boolean = () => true) =>
		keys.some((k) => re.test(k) && valid(o[k]));
	if (
		!has(/^(event_?)?(name|title)$/i, (v) => typeof v === "string") ||
		!has(/start|^date/i, isDateLike)
	)
		return 0;
	return 1 + +has(/venue|location|address/i) + +has(/desc|summary|about/i);
}

/** Drop nulls, booleans, styling props and RSC refs; cap depth, arrays and strings. */
function compact(v: any, depth = 0): any {
	if (typeof v === "string")
		return v.trim() && !v.startsWith("$") ? v.slice(0, 2000) : undefined;
	if (typeof v === "number") return v;
	if (!v || typeof v !== "object" || depth >= 3) return undefined;
	const entries = Array.isArray(v)
		? v.slice(0, 5).map((x, i) => [i, x])
		: Object.entries(v).filter(
				([k]) => !/^(__|data-)|className|font|color|^id$/i.test(k),
			);
	const kept = entries
		.map(([k, x]) => [k, compact(x, depth + 1)])
		.filter(([, x]) => x !== undefined);
	if (!kept.length) return undefined;
	return Array.isArray(v) ? kept.map(([, x]) => x) : Object.fromEntries(kept);
}

/**
 * Find the most event-like object in a page's hydration data (Next.js, Nuxt,
 * Apollo and other JSON script tags, or Next.js RSC rows), compacted for AI.
 */
export function findHydratedEvent(html: string): Record<string, any> | null {
	let best = { score: 0, size: 0, obj: null as any };
	const stack = hydrationBlobs(html);
	while (stack.length) {
		const o = stack.pop();
		if (!o || typeof o !== "object") continue;
		for (const v of Object.values(o)) stack.push(v);
		const score = Array.isArray(o) ? 0 : eventScore(o);
		if (!score || score < best.score) continue;
		const size = JSON.stringify(o).length;
		if (score > best.score || size > best.size) best = { score, size, obj: o };
	}
	return best.obj ? (compact(best.obj) ?? null) : null;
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
	const {
		date: startDate,
		time: startTime,
		timezone,
	} = parseIsoDateTime(startIso);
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
		timezone,
		time: [startTime, endTime].filter(Boolean).join(" - ") || undefined,
		sortDateTime: startIso,
		isPhysicalLocation: loc["@type"] === "Place",
		url: event.url,
	};
}

/** Return the URL of the highest-resolution item, or undefined. */
const bestResolutionUrl = (items: any[], key: string): string | undefined =>
	Array.isArray(items) && items.length
		? [...items].sort(
				(a, b) =>
					(b.width || b.config_width || 0) *
						(b.height || b.config_height || 0) -
					(a.width || a.config_width || 0) * (a.height || a.config_height || 0),
			)[0]?.[key]
		: undefined;

/** Extract image URL from common nested structures. */
export function extractImageUrl(data: any): string | undefined {
	if (typeof data !== "object" || data === null) return undefined;

	const candidates =
		findValueByKey(data, "image_versions2")?.candidates || data.candidates;
	const url = bestResolutionUrl(candidates, "url");
	if (url) return url;

	const resources = findValueByKey(data, "display_resources");
	const src = bestResolutionUrl(resources, "src");
	if (src) return src;

	return (
		findValueByKey(data, "display_url") ||
		data.graphql?.shortcode_media?.display_url ||
		data.og_data?.image
	);
}
