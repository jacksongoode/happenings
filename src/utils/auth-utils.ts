import type { D1Database } from "@cloudflare/workers-types";

export type User = {
	id: string;
	username: string;
	isAuthenticated: boolean;
};

export type ServerUser = User;

export const isValidUsername = (username: string): boolean => {
	return /^[a-z0-9-]{3,20}$/.test(username);
};

export const isValidEmojiPassword = (password: string): boolean => {
	if (!password) return false;

	// Use Intl.Segmenter to count visual characters (graphemes).
	// This correctly handles skin-tone sequences, families, and variation selectors.
	const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
	const segments = Array.from(segmenter.segment(password));

	// Must be exactly one visual character.
	if (segments.length !== 1) return false;

	// The character must be an emoji or symbol, but NOT a standard letter/number.
	if (/[a-zA-Z0-9]/.test(password)) return false;

	// Check if it has the Emoji property.
	return /\p{Emoji}/u.test(password);
};

/**
 * Shared PBKDF2 derivation logic
 */
const derivePbkdf2 = async (
	password: string,
	salt: Uint8Array,
	iterations: number,
) => {
	const encoder = new TextEncoder();
	const baseKey = await crypto.subtle.importKey(
		"raw",
		encoder.encode(password),
		"PBKDF2",
		false,
		["deriveBits"],
	);

	return await crypto.subtle.deriveBits(
		{ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
		baseKey,
		256,
	);
};

const bufToHex = (buf: ArrayBuffer) =>
	Array.from(new Uint8Array(buf))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");

/**
 * Hashes a password using PBKDF2.
 */
export const hashPassword = async (password: string): Promise<string> => {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const iterations = 100000;
	const derivedBits = await derivePbkdf2(password, salt, iterations);
	return `pbkdf2:${iterations}:${bufToHex(salt.buffer)}:${bufToHex(derivedBits)}`;
};

/**
 * Verifies a password against a PBKDF2 hash string.
 */
export const verifyPassword = async (
	password: string,
	storedHash: string,
): Promise<boolean> => {
	const [type, iterStr, saltHex, hash] = storedHash.split(":");
	if (type !== "pbkdf2") return false;

	const salt = new Uint8Array(
		(saltHex.match(/.{1,2}/g) ?? []).map((byte) => parseInt(byte, 16)),
	);
	const derivedBits = await derivePbkdf2(password, salt, parseInt(iterStr, 10));
	return bufToHex(derivedBits) === hash;
};

export const verifySessionValue = async (
	sessionId: string | null | undefined,
	db: D1Database,
): Promise<ServerUser | null> => {
	if (!sessionId) return null;
	try {
		const session = await db
			.prepare(
				`SELECT s.user_id, u.username FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.id = ? AND s.expires_at > CURRENT_TIMESTAMP`,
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
