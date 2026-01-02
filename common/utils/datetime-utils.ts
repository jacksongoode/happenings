import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import isBetween from "dayjs/plugin/isBetween";
import isToday from "dayjs/plugin/isToday";
import localizedFormat from "dayjs/plugin/localizedFormat";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { EVENT_CONSTANTS } from "../../common/constants";

// Initialize Day.js plugins
dayjs.extend(customParseFormat);
dayjs.extend(localizedFormat);
dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isToday);
dayjs.extend(isBetween);

// Time parsing formats
const TIME_PARSE_FORMATS = [
	"h:mm A Z",
	"hh:mm A Z",
	"h A Z",
	"H:mm Z",
	"HH:mm Z",
	"h:mm A",
	"hh:mm A",
	"h A",
	"H:mm",
	"HH:mm",
];

/**
 * Helper to parse and format a single time string consistently.
 * Returns null if invalid.
 * Returns object with formatted string and original dayjs object.
 */
function parseAndFormatSingleTime(
	timeStr: string,
): { formatted: string; time: dayjs.Dayjs } | null {
	if (
		!timeStr ||
		!timeStr.trim() ||
		timeStr.toLowerCase() === "no specific time"
	)
		return null;

	const parsedTime = dayjs(timeStr, TIME_PARSE_FORMATS, true); // Use strict parsing

	if (parsedTime.isValid()) {
		// Format consistently to hh:mm A
		return { formatted: parsedTime.format("hh:mm A"), time: parsedTime };
	}

	return null;
}

interface DateInfo {
	type: "single" | "range" | "series";
	start?: string;
	end?: string;
	dates?: string[]; // for series
}

/**
 * Processes the date object from the AI response.
 */
export function processDateInfo(dateData: DateInfo): {
	startDate?: string;
	endDate?: string;
	displayDate: string;
} {
	let startDate: string | undefined;
	let endDate: string | undefined;
	let displayDate: string = EVENT_CONSTANTS.DATE_TBD;

	if (!dateData) return { displayDate }; // Return default if no date data

	try {
		if (dateData.type === "single" && dateData.start) {
			const parsedStart = dayjs(dateData.start);
			if (parsedStart.isValid()) {
				startDate = parsedStart.format("YYYY-MM-DD");
				displayDate = parsedStart.format("ddd, MMM D, YYYY");
			}
		} else if (dateData.type === "range" && dateData.start && dateData.end) {
			const parsedStart = dayjs(dateData.start);
			const parsedEnd = dayjs(dateData.end);
			// Ensure both dates are valid and end is not before start
			if (
				parsedStart.isValid() &&
				parsedEnd.isValid() &&
				!parsedEnd.isBefore(parsedStart, "day")
			) {
				startDate = parsedStart.format("YYYY-MM-DD");
				endDate = parsedEnd.format("YYYY-MM-DD");
				const displayStart = parsedStart.format("ddd, MMM D, YYYY");
				const displayEnd = parsedEnd.format("ddd, MMM D, YYYY");
				// If it's a single day range, just show one date
				displayDate =
					displayStart === displayEnd
						? displayStart
						: `${displayStart} - ${displayEnd}`;
			} else if (parsedStart.isValid()) {
				// Fallback if end date is invalid/before start
				startDate = parsedStart.format("YYYY-MM-DD");
				displayDate = parsedStart.format("ddd, MMM D, YYYY");
			}
		} else if (
			dateData.type === "series" &&
			Array.isArray(dateData.dates) &&
			dateData.dates.length > 0
		) {
			const firstDate = dayjs(dateData.dates[0]);
			if (firstDate.isValid()) {
				startDate = firstDate.format("YYYY-MM-DD");
				displayDate = `${firstDate.format("ddd, MMM D, YYYY")} (Series)`;
			}
		}
	} catch (error) {
		console.error("Error processing date info:", error, dateData);
	}
	return { startDate, endDate, displayDate };
}

interface TimeInfo {
	type: "single" | "range" | "multiple";
	start?: string;
	end?: string;
	times?: string[]; // for multiple
}

/**
 * Processes the time object from the AI response.
 */
export function processTimeInfo(timeData: TimeInfo): {
	startTime?: string;
	endTime?: string;
	displayTime: string;
} {
	let startTime: string | undefined;
	let endTime: string | undefined;
	let displayTime: string = EVENT_CONSTANTS.TIME_TBD;

	if (!timeData) return { displayTime }; // Return only used fields

	// Attempt to parse start and end times upfront
	const parsedStart = timeData.start
		? parseAndFormatSingleTime(timeData.start)
		: null;
	const parsedEnd = timeData.end
		? parseAndFormatSingleTime(timeData.end)
		: null;

	try {
		const type = timeData.type;

		if (type === "single" && parsedStart) {
			startTime = parsedStart.formatted;
			displayTime = startTime;
			// Check for valid end time that is after start
			if (parsedEnd?.time.isAfter(parsedStart.time)) {
				endTime = parsedEnd.formatted;
				if (endTime !== startTime) {
					// Only update display if end time is different
					displayTime = `${startTime} - ${endTime}`;
				}
			}
		} else if (type === "range" && parsedStart && parsedEnd) {
			// Check validity and ensure end is chronologically after start
			if (parsedEnd.time.isAfter(parsedStart.time)) {
				startTime = parsedStart.formatted;
				endTime = parsedEnd.formatted;
				displayTime =
					startTime === endTime ? startTime : `${startTime} - ${endTime}`;
			} else {
				// Fallback to just start time if end is invalid/not after
				startTime = parsedStart.formatted;
				displayTime = startTime;
			}
		} else if (
			type === "multiple" &&
			Array.isArray(timeData.times) &&
			timeData.times.length > 0
		) {
			// Try parsing the first time in the series
			const firstTime = parseAndFormatSingleTime(timeData.times[0]);
			if (firstTime) {
				startTime = firstTime.formatted;
				displayTime = `${firstTime.formatted} (Multiple Times)`;
			}
		} else if (!type && typeof timeData === "string") {
			// Handle plain string fallback if type is missing
			const parsedTime = parseAndFormatSingleTime(timeData);
			if (parsedTime) {
				startTime = parsedTime.formatted;
				displayTime = parsedTime.formatted;
			}
		}
	} catch (error) {
		console.error("Error processing time info:", error, timeData);
	}
	return { startTime, endTime, displayTime };
}

/**
 * Calculates sortDateTime from structured date and time values.
 * @param startDate Date in YYYY-MM-DD format
 * @param startTime Time in hh:mm A format (optional)
 * @returns ISO 8601 sortDateTime string or fallback
 */
export function calculateSortDateTime(
	startDate?: string,
	startTime?: string,
): string {
	if (!startDate) {
		return EVENT_CONSTANTS.FALLBACK_DATE;
	}

	const timeForSort = startTime
		? dayjs(startTime, "hh:mm A").format("HH:mm:ss")
		: "00:00:00";
	return `${startDate}T${timeForSort}`;
}

/**
 * Parses display date/time strings back to structured format.
 * Used when editing events to convert user-visible strings back to structured data.
 * @param displayDate The display date string (e.g., "Fri, Jul 19, 2024" or "Fri, Jul 19, 2024 - Sun, Jul 21, 2024")
 * @param displayTime The display time string (e.g., "7:00 PM" or "7:00 PM - 9:00 PM")
 * @returns Object with startDate, endDate, startTime, endTime, and sortDateTime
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
	let sortDateTime: string = EVENT_CONSTANTS.FALLBACK_DATE; // Default fallback

	// Parse date display string
	if (displayDate && displayDate !== EVENT_CONSTANTS.DATE_TBD) {
		try {
			// Check if it's a date range (contains " - ")
			if (displayDate.includes(" - ")) {
				const parts = displayDate.split(" - ");
				const parsedStart = dayjs(parts[0].trim());
				const parsedEnd = dayjs(parts[1].trim());

				if (parsedStart.isValid()) {
					startDate = parsedStart.format("YYYY-MM-DD");
				}
				if (parsedEnd.isValid()) {
					endDate = parsedEnd.format("YYYY-MM-DD");
				}
			} else {
				// Single date
				const parsed = dayjs(displayDate.trim());
				if (parsed.isValid()) {
					startDate = parsed.format("YYYY-MM-DD");
				}
			}
		} catch (error) {
			console.error("Error parsing display date:", error, displayDate);
		}
	}

	// Parse time display string
	if (
		displayTime &&
		displayTime !== EVENT_CONSTANTS.TIME_TBD &&
		displayTime !== ""
	) {
		try {
			// Check if it's a time range (contains " - ")
			if (displayTime.includes(" - ")) {
				const parts = displayTime.split(" - ");
				const parsedStart = dayjs(parts[0].trim(), TIME_PARSE_FORMATS);
				const parsedEnd = dayjs(parts[1].trim(), TIME_PARSE_FORMATS);

				if (parsedStart.isValid()) {
					startTime = parsedStart.format("hh:mm A");
				}
				if (parsedEnd.isValid()) {
					endTime = parsedEnd.format("hh:mm A");
				}
			} else {
				// Single time
				const parsed = dayjs(displayTime.trim(), TIME_PARSE_FORMATS);
				if (parsed.isValid()) {
					startTime = parsed.format("hh:mm A");
				}
			}
		} catch (error) {
			console.error("Error parsing display time:", error, displayTime);
		}
	}

	// Calculate sortDateTime using shared helper
	sortDateTime = calculateSortDateTime(startDate, startTime);

	return {
		startDate,
		endDate,
		startTime,
		endTime,
		sortDateTime,
	};
}
