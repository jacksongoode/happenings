import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { EVENT_CONSTANTS } from "../constants";

dayjs.extend(customParseFormat);

export const DATE_FORMAT = "YYYY-MM-DD";
export const DISPLAY_DATE_FORMAT = "ddd, MMM D, YYYY";
export const DISPLAY_TIME_FORMAT = "hh:mm A";

// 12h with AM/PM (padded + unpadded) and 24h. Peatix/Eventbrite/RA emit
// 24h via .slice(11, 16); the AI parser emits 12h.
export const TIME_FORMATS = ["hh:mm A", "h:mm A", "H:mm", "HH:mm"] as const;

export const DATE_TIME_FORMATS = TIME_FORMATS.map(
	(f) => `YYYY-MM-DD ${f}` as const,
);

/** Parse a time string in any supported format. Returns null on failure. */
export const parseTime = (s: string | undefined): dayjs.Dayjs | null => {
	if (!s) return null;
	const d = dayjs(s, TIME_FORMATS as unknown as string[]);
	return d.isValid() ? d : null;
};

// Matches "YYYY-MM-DD" with an optional "T"/space-separated time and offset:
// "2026-12-25", "2026-10-22T19:00:00-07:00", "2026-09-22 18:30:00 -0700".
// A bare "YYYY-MM" deliberately does not match, so callers fall back instead of
// storing a bogus date.
const ISO_DATE_TIME_RE =
	/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Normalize a captured zone ("Z", "+0900", "-07:00") to "±HH:MM". */
const normalizeUtcOffset = (zone: string): string => {
	if (zone === "Z" || zone === "z") return "+00:00";
	const digits = zone.slice(1).replace(":", "");
	return `${zone[0]}${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
};

/**
 * Split an ISO 8601-ish string into validated date + time fields, preserving a
 * fixed UTC offset when present (e.g. "-07:00"). A bare "YYYY-MM" deliberately
 * does not match, so callers fall back instead of storing a bogus date.
 */
export const parseIsoDateTime = (
	iso?: string,
): { date?: string; time?: string; timezone?: string } => {
	const match = iso?.trim().match(ISO_DATE_TIME_RE);
	if (!match) return {};

	const [, year, month, day, hour, minute, zone] = match;
	const date = `${year}-${month}-${day}`;
	// Strict parse rejects impossible dates (e.g. 2026-02-30).
	if (!dayjs(date, DATE_FORMAT, true).isValid()) return {};

	const result: { date?: string; time?: string; timezone?: string } = { date };
	if (
		hour !== undefined &&
		minute !== undefined &&
		+hour < 24 &&
		+minute < 60
	) {
		result.time = `${hour}:${minute}`;
	}
	if (zone) result.timezone = normalizeUtcOffset(zone);
	return result;
};

export function isDateInPast(dateStr: string | undefined): boolean {
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) return false;
	const parts = dateStr.split(" - ");
	const dateToCheck = parts[parts.length - 1].trim();
	const today = dayjs().startOf("day");
	const eventDate = dayjs(dateToCheck);
	if (!eventDate.isValid()) return false;
	return eventDate.startOf("day").isBefore(today);
}

export function calculateSortDateTime(
	startDate?: string,
	startTime?: string,
): string {
	if (!startDate) return EVENT_CONSTANTS.FALLBACK_DATE;
	const timePart = startTime
		? (parseTime(startTime)?.format("HH:mm:ss") ?? "00:00:00")
		: "00:00:00";
	return `${startDate}T${timePart}`;
}

export function parseDisplayDateTime(
	displayDate?: string,
	displayTime?: string,
): {
	startDate?: string;
	endDate?: string;
	startTime?: string;
	endTime?: string;
	sortDateTime: string;
} {
	let startDate: string | undefined;
	let endDate: string | undefined;
	let startTime: string | undefined;
	let endTime: string | undefined;

	if (displayDate && displayDate !== EVENT_CONSTANTS.DATE_TBD) {
		const parts = displayDate.split(" - ");
		const parse = (s: string) => {
			const d = dayjs(s.trim());
			return d.isValid() ? d.format(DATE_FORMAT) : undefined;
		};
		startDate = parse(parts[0]);
		if (parts.length > 1) endDate = parse(parts[1]);
	}

	if (displayTime && displayTime !== EVENT_CONSTANTS.TIME_TBD) {
		const parts = displayTime.split(" - ");
		const parse = (s: string) =>
			parseTime(s.trim())?.format(DISPLAY_TIME_FORMAT) ?? undefined;
		startTime = parse(parts[0]);
		if (parts.length > 1) endTime = parse(parts[1]);
	}

	return {
		startDate,
		endDate,
		startTime,
		endTime,
		sortDateTime: calculateSortDateTime(startDate, startTime),
	};
}
