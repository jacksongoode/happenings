import { jsonrepair } from "jsonrepair";
import { EVENT_CONSTANTS } from "../../common/constants";
import type { EntryDetails, RecurrenceInfo } from "../../common/types";
import { calculateSortDateTime } from "../../common/utils/datetime";
import { processDateInfo, processTimeInfo } from "../utils/datetime-server";
import { generateRecurrenceRule } from "../utils/recurrence-server";
import { getMapLink } from "../../common/utils/event";
import { decodeAllEscapes } from "../utils/text";

/** Returns a default fallback object when parsing fails. */
export function getFallback(
	fallbackData?: Partial<EntryDetails>,
): EntryDetails {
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
export function resolveImageUrl(
	imageUrl: string | undefined,
	sourceUrl: string,
): string | undefined {
	if (!imageUrl) return undefined;
	try {
		const resolvedUrl = new URL(imageUrl, sourceUrl);
		if (resolvedUrl.protocol === "http:" || resolvedUrl.protocol === "https:") {
			return resolvedUrl.href;
		}
		console.warn(
			`Resolved URL "${resolvedUrl.href}" has non-HTTP(S) protocol.`,
		);
	} catch {
		// Ignore resolving errors
	}
	return undefined;
}

/** Recursively decodes escaped characters in all string fields of an object. */
export function cleanAllTextFields(obj: any): void {
	if (!obj || typeof obj !== "object") return;
	for (const key in obj) {
		if (Object.hasOwn(obj, key)) {
			const value = obj[key];
			if (typeof value === "string") {
				obj[key] = decodeAllEscapes(value);
			} else if (typeof value === "object" && value !== null) {
				cleanAllTextFields(value);
			}
		}
	}
}

const VALID_FREQUENCIES = new Set(["daily", "weekly", "monthly", "yearly"]);

/** Extracts and validates recurrence data from the AI response. */
function extractRecurrence(
	parsedData: any,
): { isRepeating: boolean; recurrence?: RecurrenceInfo } {
	const isRepeating = parsedData.is_repeating === true;
	if (!isRepeating || !parsedData.recurrence) return { isRepeating: false };

	const r = parsedData.recurrence;
	const frequency =
		typeof r.frequency === "string" && VALID_FREQUENCIES.has(r.frequency)
			? (r.frequency as RecurrenceInfo["frequency"])
			: undefined;
	if (!frequency) return { isRepeating: false };

	const recurrence: RecurrenceInfo = {
		frequency,
		interval: typeof r.interval === "number" && r.interval > 0 ? r.interval : 1,
		days: Array.isArray(r.days)
			? r.days.map((d: string) => String(d).toUpperCase())
			: undefined,
		until:
			typeof r.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.until)
				? r.until
				: undefined,
		count: typeof r.count === "number" && r.count > 0 ? r.count : undefined,
		humanReadable: typeof r.human_readable === "string" ? r.human_readable : "",
	};

	return { isRepeating: true, recurrence };
}

/**
 * Parses and validates the JSON response from the LLM.
 * Uses jsonrepair to fix common malformations (e.g. trailing commas, missing quotes).
 */
export function parseAiResponse(
	text: string,
	extractedImage: string | undefined,
	sourceUrl: string,
): EntryDetails {
	if (!text) {
		console.warn("parseAiResponse received empty text.");
		return getFallback({
			description: "Unable to parse event: LLM returned empty response",
			url: sourceUrl,
		});
	}

	// Architecturally prevent base64 data URIs from leaking back into our DB or KV
	// if the LLM hallucinates an image data URI or copies it from the prompt context.
	let sanitizedText = text;
	if (sanitizedText.includes("data:image")) {
		sanitizedText = sanitizedText.replace(
			/data:image\/[^;]+;base64,[a-zA-Z0-9+/]+=*/g,
			"[IMAGE_DATA_REMOVED]",
		);
	}

	try {
		// Clean the text from escapes
		const unescapedText = decodeAllEscapes(sanitizedText);

		// Attempt to repair the JSON before parsing to handle markdown wrappers or slight malformations
		let parsedData: any;
		try {
			parsedData = JSON.parse(unescapedText);
		} catch {
			console.warn("Initial JSON.parse failed, attempting jsonrepair...");
			try {
				const repairedJson = jsonrepair(unescapedText);
				parsedData = JSON.parse(repairedJson);
			} catch (repairError) {
				throw new Error("Failed to parse JSON even after jsonrepair", {
					cause: repairError,
				});
			}
		}

		if (
			typeof parsedData !== "object" ||
			parsedData === null ||
			Array.isArray(parsedData)
		) {
			throw new Error("Parsed JSON is not an object");
		}

		cleanAllTextFields(parsedData);

		const { startDate, endDate, displayDate } = processDateInfo(
			parsedData.date,
		);
		const { startTime, endTime, displayTime } = processTimeInfo(
			parsedData.time,
		);
		const sortDateTime = calculateSortDateTime(startDate, startTime);

		const locationTitle = parsedData.location_title || "";
		const location = parsedData.location || EVENT_CONSTANTS.LOCATION_TBD;
		const isPhysical = parsedData.is_physical_location === true;
		const mapLink = isPhysical ? getMapLink(location) : undefined;

		// Extract image from parsed data if not already provided
		const aiImage =
			parsedData.image ||
			parsedData.display_url ||
			(Array.isArray(parsedData.media) && parsedData.media[0]?.url);

		const { isRepeating, recurrence } = extractRecurrence(parsedData);

		const details: EntryDetails = {
			title: parsedData.title || "Untitled Event",
			date: displayDate,
			time: displayTime,
			location_title: locationTitle,
			location,
			mapLink,
			description: parsedData.description || "No description available",
			accessibility_caption: parsedData.accessibility_caption || "",
			price: parsedData.price || EVENT_CONSTANTS.PRICE_TBD,
			organizer: parsedData.organizer || EVENT_CONSTANTS.ORGANIZER_TBD,
			image: resolveImageUrl(extractedImage ?? aiImage, sourceUrl),
			startDate,
			endDate,
			startTime,
			endTime,
			sortDateTime,
			timezone: parsedData.timezone || undefined,
			isPhysicalLocation: isPhysical,
			isRepeating,
			recurrence,
		};

		if (isRepeating && recurrence) {
			details.rrule = generateRecurrenceRule(recurrence, startDate, startTime, parsedData.timezone);
		}

		return details;
	} catch (error) {
		console.warn("Warning during JSON parsing in parseAiResponse:", error);
		const fallback = getFallback({ image: extractedImage });
		return {
			...fallback,
			sortDateTime: fallback.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE,
		};
	}
}
