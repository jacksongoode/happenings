import type { User as CommonUser } from '../../common/types';

// --- Crypto Helpers ---

/**
 * Converts an ArrayBuffer to a hexadecimal string.
 */
const bufferToHex = (buffer: ArrayBuffer): string => {
	return Array.from(new Uint8Array(buffer))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
};

/**
 * Converts a hexadecimal string to a Uint8Array.
 */
const hexToUint8Array = (hexString: string): Uint8Array => {
	const match = hexString.match(/.{1,2}/g);
	if (!match) {
		throw new Error('Invalid hex string for conversion');
	}
	return new Uint8Array(match.map((byte) => parseInt(byte, 16)));
};

/**
 * Generates a random salt as a hex string (kept for potential other uses, but PBKDF2 handles salt internally).
 * Note: hashPasswordPBKDF2 now generates its own salt if not provided.
 * @param length The number of random bytes to generate (default: 16).
 */
export const generateSaltHex = (length = 16): string => {
	const saltBytes = new Uint8Array(length);
	crypto.getRandomValues(saltBytes);
	return bufferToHex(saltBytes);
};

/**
 * Hashes a password using PBKDF2 with SHA-256.
 * Generates a new salt if one is not provided.
 * @param password The plain text password.
 * @param providedSalt Optional existing salt (Uint8Array).
 * @returns A Promise resolving to the "saltHex:hashHex" string.
 */
export const hashPasswordPBKDF2 = async (password: string, providedSalt?: Uint8Array): Promise<string> => {
	const encoder = new TextEncoder();
	const salt = providedSalt || crypto.getRandomValues(new Uint8Array(16)); // 16-byte salt
	const keyMaterial = await crypto.subtle.importKey(
		'raw',
		encoder.encode(password),
		{ name: 'PBKDF2' },
		false,
		['deriveBits', 'deriveKey'],
	);
	const key = await crypto.subtle.deriveKey(
		{
			name: 'PBKDF2',
			salt: salt,
			iterations: 100000, // Recommended iterations
			hash: 'SHA-256',
		},
		keyMaterial,
		{ name: 'AES-GCM', length: 256 }, // The derived key type doesn't matter much here, just need to derive bits
		true,
		['encrypt', 'decrypt'], // Dummy usages
	);
	const exportedKey = (await crypto.subtle.exportKey('raw', key)) as ArrayBuffer;
	const hashBuffer = new Uint8Array(exportedKey);
	const hashHex = bufferToHex(hashBuffer);
	const saltHex = bufferToHex(salt);
	return `${saltHex}:${hashHex}`; // Store as salt:hash
};

/**
 * Verifies a password attempt against a stored salt and hash string (saltHex:hashHex).
 * Uses PBKDF2 and a timing-safe comparison.
 * @param storedSaltAndHash The "saltHex:hashHex" string from storage.
 * @param passwordAttempt The plain text password attempt.
 * @returns A Promise resolving to true if the password is valid, false otherwise.
 */
export const verifyPassword = async (storedSaltAndHash: string, passwordAttempt: string): Promise<boolean> => {
	const parts = storedSaltAndHash.split(':');
	if (parts.length !== 2) {
		console.error("Invalid stored hash format. Expected 'salt:hash'.");
		return false; // Or throw an error
	}
	const [saltHex, originalHashHex] = parts;
	const salt = hexToUint8Array(saltHex);

	// Hash the attempt using the extracted salt
	const attemptSaltAndHash = await hashPasswordPBKDF2(passwordAttempt, salt);
	const [, attemptHashHex] = attemptSaltAndHash.split(':');

	// Compare using timingSafeEqual
	const originalHashBytes = hexToUint8Array(originalHashHex);
	const attemptHashBytes = hexToUint8Array(attemptHashHex);

	if (originalHashBytes.length !== attemptHashBytes.length) {
		// This should not happen if the same hash function is used, but check just in case
		console.error('Hash length mismatch during verification.');
		return false;
	}
	if (originalHashBytes.length === 0) {
		console.error('Cannot verify empty hash.');
		return false;
	}

	// Try Cloudflare's non-standard crypto.timingSafeEqual first
	if (typeof (crypto as any).timingSafeEqual === 'function') {
		try {
			// Ensure inputs are ArrayBuffer or TypedArray
			return (crypto as any).timingSafeEqual(originalHashBytes.buffer, attemptHashBytes.buffer);
		} catch (e) {
			console.error('Error using crypto.timingSafeEqual:', e);
			// Fallback to manual comparison if the function fails unexpectedly
		}
	}

	// Manual constant-time comparison (fallback if crypto.timingSafeEqual is unavailable or fails)
	console.warn('crypto.timingSafeEqual not available or failed, using manual constant-time comparison.');
	let diff = 0;
	for (let i = 0; i < originalHashBytes.length; i++) {
		diff |= originalHashBytes[i] ^ attemptHashBytes[i];
	}
	return diff === 0;
};

// --- User Types & Validation ---

// Define the User type specific to the server-side context
// (potentially including fields not sent to the client)
export type User = {
	id: string; // e.g., username or a UUID
	username: string;
	isAuthenticated: boolean;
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
 * Allows exactly 1 emoji character.
 * Note: This is a basic check and might need refinement based on actual emoji range.
 */
export const isValidEmojiPassword = (password: string): boolean => {
	// This is a simplified check. A more robust check might involve Unicode ranges.
	// Checks if the string contains exactly 1 character that is likely an emoji.
	const emojiRegex = /^(?:[\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u{200D}]){1}$/u;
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
