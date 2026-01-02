import type { D1Database } from "@cloudflare/workers-types";

// Define the User type specific to the server-side context
export type User = {
	id: string;
	username: string;
	isAuthenticated: boolean;
};

// Alias for clarity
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
 * Allows exactly 1 emoji character.
 */
export const isValidEmojiPassword = (password: string): boolean => {
	const emojiRegex =
		/^(?:[\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u{200D}]){1}$/u;
	return emojiRegex.test(password);
};

/**
 * Verifies a session value by checking the D1 sessions table.
 * @param sessionId The secure session ID from the cookie
 * @param db The Cloudflare D1 database instance
 * @returns A Promise resolving to the User object if valid, otherwise null.
 */
export const verifySessionValue = async (
	sessionId: string | null | undefined,
	db: D1Database,
): Promise<ServerUser | null> => {
	if (!sessionId) {
		return null;
	}

	try {
		const session = await db
			.prepare(
				`SELECT s.user_id, u.username
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         WHERE s.id = ? AND s.expires_at > CURRENT_TIMESTAMP`,
			)
			.bind(sessionId)
			.first<any>();

		if (session) {
			return {
				id: session.user_id,
				username: session.username,
				isAuthenticated: true,
			};
		}
	} catch (error) {
		console.error(`Error verifying session ${sessionId}:`, error);
	}
	return null;
};
