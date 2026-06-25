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

/** Split an ISO 8601 string into structured date+time fields. */
export const parseIsoDateTime = (
	iso?: string,
): { date?: string; time?: string } => {
	if (!iso) return {};
	const date = iso.slice(0, 10);
	const time = iso.slice(11, 16) || undefined;
	return { date, time };
};

/**
 * Checks if a date string represents a date in the past.
 */
export function isDateInPast(dateStr: string | undefined): boolean {
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) return false;
	const parts = dateStr.split(" - ");
	const dateToCheck = parts[parts.length - 1].trim();
	const today = dayjs().startOf("day");
	const eventDate = dayjs(dateToCheck);
	if (!eventDate.isValid()) return false;
	return eventDate.startOf("day").isBefore(today);
}

/**
 * Calculates sortDateTime from structured date and time values.
 */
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

/**
 * Parses display date/time strings back to structured format.
 */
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
