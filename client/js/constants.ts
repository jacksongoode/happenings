/**
 * Centralized constants for the application
 */

export const API_CONFIG = {
	BASE_URL: "/api",
	TIMEOUTS: {
		LINK_ANALYSIS: 15000,
		PHOTO_ANALYSIS: 25000, // Slightly longer than server to account for upload
	},
	AUTH_ENDPOINTS: [
		"me",
		"login",
		"logout",
		"register",
		"account",
		"me/calendar-url",
		"me/regenerate-calendar-token",
	],
};

export const IMAGE_CONFIG = {
	MAX_FILE_SIZE_MB: 10,
	COMPRESSION: {
		QUALITY: 0.85,
		MAX_WIDTH: 2000,
		MAX_HEIGHT: 2000,
	},
};

export const STORAGE_KEYS = {
	USER: "happenings_user",
	USER_ENTRIES: "happenings_user_entries",
};
