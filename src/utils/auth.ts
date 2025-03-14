export interface User {
	id: string;
	username: string;
	isAuthenticated: boolean;
}

const COOKIE_NAME = 'happenings_session';

/**
 * Extract user information from the request
 * Checks cookies for authenticated users or extracts from subdomain
 */
export function getUserFromRequest(request: Request): User {
	const url = new URL(request.url);

	// Check for authenticated session in cookies
	const cookies = parseCookies(request.headers.get('Cookie') || '');
	const sessionToken = cookies[COOKIE_NAME];

	if (sessionToken) {
		try {
			// Attempt to parse the session token
			const userData = JSON.parse(atob(sessionToken));
			if (userData && userData.id && userData.username) {
				return {
					id: userData.id,
					username: userData.username,
					isAuthenticated: true,
				};
			}
		} catch (e) {
			// Invalid session token, continue with extraction from hostname
		}
	}

	// Extract from hostname for subdomain-based access
	// Format: username.happening.app
	const hostParts = url.hostname.split('.');
	if (hostParts.length > 2) {
		const username = hostParts[0];
		// Return user from subdomain but mark as unauthenticated
		return {
			id: username, // Use username as ID for unauthenticated subdomain access
			username,
			isAuthenticated: false,
		};
	}

	// Default to anonymous user on main domain
	return {
		id: 'anonymous',
		username: 'anonymous',
		isAuthenticated: false,
	};
}

/**
 * Create a session token from user data
 */
export function createSessionToken(user: User): string {
	const userData = {
		id: user.id,
		username: user.username,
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
 * Validate emoji password (simple implementation)
 * Only accepts passwords consisting of 1 emoji character
 */
export function isValidEmojiPassword(password: string): boolean {
	// Simple emoji regex for a single emoji
	const emojiRegex = /^[\p{Emoji}]{1}$/u;
	return emojiRegex.test(password);
}

/**
 * Validate username format
 */
export function isValidUsername(username: string): boolean {
	// Allow alphanumeric characters and hyphens, 3-20 characters
	return /^[a-z0-9-]{3,20}$/.test(username);
}
