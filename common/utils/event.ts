import { EVENT_CONSTANTS, MAPS_BASE_URL } from "../constants";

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
