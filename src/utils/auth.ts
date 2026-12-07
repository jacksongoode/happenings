import type { D1Database } from "@cloudflare/workers-types";

export type User = {
	id: string;
	username: string;
	isAuthenticated: boolean;
};

export type ServerUser = User;

export const SESSION_MAX_AGE = 365 * 24 * 60 * 60;

export const isSecure = (url: string) => new URL(url).protocol === "https:";

export const createSession = async (
	db: D1Database,
	userId: string,
): Promise<{ sessionId: string; expiresAt: string }> => {
	const sessionId = crypto.randomUUID();
	const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000)
		.toISOString()
		.replace("T", " ")
		.substring(0, 19);
	await db
		.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
		.bind(sessionId, userId, expiresAt)
		.run();
	return { sessionId, expiresAt };
};

export const refreshSession = async (
	db: D1Database,
	sessionId: string,
): Promise<void> => {
	const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000)
		.toISOString()
		.replace("T", " ")
		.substring(0, 19);
	await db
		.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?")
		.bind(expiresAt, sessionId)
		.run();
};

export const isValidUsername = (username: string): boolean => {
	return /^[a-z0-9_-]{3,20}$/.test(username);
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
): Promise<(ServerUser & { sessionId: string; expiresAt?: string }) | null> => {
	if (!sessionId) return null;
	try {
		const session = await db
			.prepare(
				`SELECT s.id, s.user_id, u.username, s.expires_at FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.id = ? AND s.expires_at > CURRENT_TIMESTAMP`,
			)
			.bind(sessionId)
			.first<any>();

		if (session) {
			return {
				sessionId: session.id,
				id: session.user_id,
				username: session.username,
				isAuthenticated: true,
				expiresAt: session.expires_at,
			};
		}
	} catch (error) {
		console.error(`Error verifying session ${sessionId}:`, error);
	}
	return null;
};

// Refresh window: only extend sessions that are within this fraction of their
// lifetime from expiring, so we avoid a D1 write on every request.
export const SESSION_REFRESH_WINDOW_FRACTION = 0.5;

// Stored as "YYYY-MM-DD HH:MM:SS" in UTC (see createSession).
const parseStoredDate = (value: string): number => {
	const ms = Date.parse(value.replace(" ", "T") + "Z");
	return Number.isNaN(ms) ? 0 : ms;
};

/**
 * Whether a session is close enough to expiry to warrant a sliding refresh.
 * @param expiresAt Stored session expiry, or undefined if unknown.
 * @param now Epoch ms, defaults to current time.
 */
export const shouldRefreshSession = (
	expiresAt: string | undefined,
	now: number = Date.now(),
): boolean => {
	if (!expiresAt) return true;
	const remaining = parseStoredDate(expiresAt) - now;
	return remaining < SESSION_MAX_AGE * 1000 * SESSION_REFRESH_WINDOW_FRACTION;
};
