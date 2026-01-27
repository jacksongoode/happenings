/**
 * Shared constants between client and server
 */

export const EVENT_CONSTANTS = {
	FALLBACK_DATE: "9999-12-31T23:59:59",
	SQL_FALLBACK_DATE: "9999-12-31",
	TITLE_UNABLE_TO_PARSE: "Unable to parse event",
	DATE_TBD: "Date TBD",
	TIME_TBD: "No specific time",
	LOCATION_TBD: "Location TBD",
	PRICE_TBD: "Price not specified",
	ORGANIZER_TBD: "Organizer not specified",
} as const;

export const FIELD_FALLBACKS: Record<string, string> = {
	title: "Untitled Event",
	date: EVENT_CONSTANTS.DATE_TBD,
	time: EVENT_CONSTANTS.TIME_TBD,
	location: EVENT_CONSTANTS.LOCATION_TBD,
	price: EVENT_CONSTANTS.PRICE_TBD,
	organizer: EVENT_CONSTANTS.ORGANIZER_TBD,
	description: "No description available",
} as const;

export const MAPS_BASE_URL = "https://www.google.com/maps/search/?api=1&query=";

export const AUTH_CONSTANTS = {
	ANONYMOUS_ID: "anonymous",
	ANONYMOUS_USER: "anonymous",
} as const;

export const NETWORK_CONSTANTS = {
	MAX_FETCH_SIZE_BYTES: 1024 * 1024, // 1MB safety cap for network requests
	MAX_PROCESSING_HTML_CHARS: 500000, // Max characters to clean/scrape for AI
} as const;
