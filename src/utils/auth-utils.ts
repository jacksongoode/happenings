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
	return user.username;
};

/**
 * Verifies a session value by checking if the username exists in the KV store.
 * Requires KV access.
 * @param value The session value (username) from the cookie.
 * @param kv The KVNamespace instance (env.HAPPENINGS).
 * @returns A Promise resolving to the User object if valid and found, otherwise null.
 */
export const verifySessionValue = async (value: string | null | undefined, kv: KVNamespace): Promise<ServerUser | null> => {
	if (!value) {
		console.log('[AuthVerify] No session value provided.');
		return null;
	}

	// Check if the value has a valid username format
	if (!isValidUsername(value)) {
		console.log(`[AuthVerify] Invalid username format in session value: ${value}`);
		return null;
	}

	const username = value;
	const userKey = `user:${username}`;

	try {
		// Check if the user actually exists in the KV store
		const userData = await kv.get(userKey);
		if (userData) {
			console.log(`[AuthVerify] User found in KV for session value: ${username}`);
			// User exists, construct and return the authenticated user object
			// We assume the stored data is just a marker or basic info,
			// so we construct the ServerUser object based on the verified username.
			return {
				id: username, // Use username as ID for consistency
				username: username,
				isAuthenticated: true,
			};
		} else {
			console.log(`[AuthVerify] User NOT found in KV for session value: ${username}`);
			return null;
		}
	} catch (error) {
		console.error(`[AuthVerify] Error accessing KV for user ${username}:`, error);
		return null;
	}
};
