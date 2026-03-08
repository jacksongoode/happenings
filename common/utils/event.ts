import { isDateInPast as baseIsDateInPast } from "./datetime";
import { EVENT_CONSTANTS, MAPS_BASE_URL } from "../constants";

/**
 * Generates a Google Maps search URL for a given location.
 */
export function getMapLink(location?: string): string | undefined {
	const trimmed = location?.trim();
	if (
		!trimmed ||
		trimmed.toLowerCase() === EVENT_CONSTANTS.LOCATION_TBD.toLowerCase()
	) {
		return undefined;
	}
	return `${MAPS_BASE_URL}${encodeURIComponent(trimmed)}`;
}

/**
 * Checks if a date string represents a date in the past.
 * Handles ranges (e.g. "Jan 1 - Jan 5") by checking the END date.
 */
export function isDateInPast(dateStr: string | undefined): boolean {
	return baseIsDateInPast(dateStr);
}
