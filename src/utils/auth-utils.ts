import type { User as CommonUser } from '../../common/types';

// Define the User type specific to the server-side context
// (potentially including fields not sent to the client)
export type User = {
	id: string; // e.g., username or a UUID
	username: string;
	isAuthenticated: boolean;
	// Add any other server-specific fields if necessary
};

// Alias for clarity in api.ts
export type ServerUser = User;

// --- Authentication Helper Functions ---

/**
 * Validates the username format.
 * Allows 3-20 lowercase alphanumeric characters or hyphens.
 */
export const isValidUsername = (username: string): boolean => {
	return /^[a-z0-9-]{3,20}$/.test(username);
};

/**
 * Validates the password format.
 * Allows 1-5 emoji characters.
 * Note: This is a basic check and might need refinement based on actual emoji range.
 */
export const isValidEmojiPassword = (password: string): boolean => {
	// This is a simplified check. A more robust check might involve Unicode ranges.
	// Checks if the string contains 1 to 5 characters that are likely emoji.
	const emojiRegex = /^(?:[\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u{200D}]){1,5}$/u;
	return emojiRegex.test(password);
};

/**
 * Creates a simple session value (e.g., the username).
 * This value will be stored directly in the cookie.
 */
export const createSessionValue = (user: CommonUser | ServerUser): string => {
	// Simple approach: Use the username as the session identifier in the cookie
	// You could add a prefix like "user:" if desired, but simplest is just the username
	return user.username;
};

/**
 * Verifies a simple session value (e.g., checks if it looks like a valid username).
 * This doesn't require secrets or complex verification, just checks the format.
 * For slightly more security, you could check if this username exists in KV,
 * but that requires an async operation and KV access here.
 */
export const verifySessionValue = (value: string | null | undefined): CommonUser | null => {
	if (!value) {
		return null;
	}

	// Basic check: Does the value look like one of our usernames?
	if (isValidUsername(value)) {
		// Construct a user object based *only* on the cookie value.
		// Assumes if the cookie has a valid username format, the user is "authenticated".
		return {
			id: value, // Use the username from the cookie as the ID
			username: value,
			isAuthenticated: true,
		};
	}

	// If the value doesn't match the expected format
	return null;
}; 