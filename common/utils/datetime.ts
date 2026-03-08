import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { EVENT_CONSTANTS } from "../constants";

dayjs.extend(customParseFormat);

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
		? dayjs(startTime, ["hh:mm A", "h:mm A", "H:mm", "HH:mm"]).format(
				"HH:mm:ss",
			)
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
			return d.isValid() ? d.format("YYYY-MM-DD") : undefined;
		};
		startDate = parse(parts[0]);
		if (parts.length > 1) endDate = parse(parts[1]);
	}

	if (displayTime && displayTime !== EVENT_CONSTANTS.TIME_TBD) {
		const parts = displayTime.split(" - ");
		const parse = (s: string) => {
			const d = dayjs(s.trim(), ["hh:mm A", "h:mm A", "H:mm", "HH:mm"]);
			return d.isValid() ? d.format("hh:mm A") : undefined;
		};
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
