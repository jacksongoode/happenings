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
 * Expects YYYY-MM-DD or a format parsable by Date.
 */
export function isDateInPast(dateStr: string | undefined): boolean {
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) return false;

	const today = new Date();
	today.setHours(0, 0, 0, 0);

	const eventDate = new Date(dateStr);
	if (Number.isNaN(eventDate.getTime())) return false;

	eventDate.setHours(0, 0, 0, 0);
	return eventDate.getTime() < today.getTime();
}
