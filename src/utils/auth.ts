export interface User {
	id: string;
	username: string;
	isAuthenticated: boolean;
}

interface SessionData {
	id: string;
	username: string;
	exp?: number;
}

const COOKIE_NAME = 'happenings_session';
// 30 days in seconds
const DEFAULT_SESSION_EXPIRY = 30 * 24 * 60 * 60;

/**
 * Extract user information from the request
 * Checks cookies for authenticated users
 */
export function getUserFromRequest(request: Request): User {
	// Check for authenticated session in cookies
	const cookies = parseCookies(request.headers.get('Cookie') || '');
	const sessionToken = cookies[COOKIE_NAME];

	if (sessionToken) {
		try {
			// Attempt to parse the session token
			const userData = parseSessionToken(sessionToken);
			if (userData) {
				return {
					id: userData.id,
					username: userData.username,
					isAuthenticated: true,
				};
			}
		} catch (e) {
			// Invalid or expired session token
		}
	}

	// Default to anonymous user
	return {
		id: 'anonymous',
		username: 'anonymous',
		isAuthenticated: false,
	};
}

/**
 * Parse and validate a session token
 * Returns null if token is invalid or expired
 */
function parseSessionToken(token: string): SessionData | null {
	try {
		const data = JSON.parse(atob(token)) as SessionData;

		// Check for required fields
		if (!data.id || !data.username) return null;

		// Check expiration if present
		if (data.exp && Date.now() > data.exp * 1000) return null;

		return data;
	} catch {
		return null;
	}
}

/**
 * Create a session token from user data
 */
export function createSessionToken(user: User, expiresInSeconds = DEFAULT_SESSION_EXPIRY): string {
	const userData: SessionData = {
		id: user.id,
		username: user.username,
		exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
	};

	return btoa(JSON.stringify(userData));
}

/**
 * Parse cookies from the cookie header
 */
function parseCookies(cookieHeader: string): Record<string, string> {
	const cookies: Record<string, string> = {};

	if (!cookieHeader) return cookies;

	cookieHeader.split(';').forEach((cookie) => {
		const [name, value] = cookie.trim().split('=');
		if (name && value) {
			cookies[name] = value;
		}
	});

	return cookies;
}

/**
 * Validate emoji password
 * Only accepts passwords consisting of 1-5 emoji characters
 */
export function isValidEmojiPassword(password: string): boolean {
	// Simple emoji regex that allows 1-5 emoji characters
	const emojiRegex = /^[\p{Emoji}]{1,5}$/u;
	return emojiRegex.test(password);
}

/**
 * Validate username format
 */
export function isValidUsername(username: string): boolean {
	// Allow alphanumeric characters and hyphens, 3-20 characters
	return /^[a-z0-9-]{3,20}$/.test(username);
}
