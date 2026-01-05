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
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) return false;

	// For ranges "Start - End", we only care if the END date is in the past.
	// Splitting by " - " is a simple heuristic that matches our format.
	const parts = dateStr.split(" - ");
	const dateToCheck = parts[parts.length - 1].trim();

	const today = new Date();
	today.setHours(0, 0, 0, 0);

	const eventDate = new Date(dateToCheck);
	if (Number.isNaN(eventDate.getTime())) return false;

	eventDate.setHours(0, 0, 0, 0);
	return eventDate.getTime() < today.getTime();
}
