/*
 * This module encapsulates all API functions for interacting with the backend
 */

import { sleep, withRetries } from './utils';
import type { LinkEntry, EntryDetails, User } from '../../common/types'; // Import shared types

// Define type for user cache
type UserCacheData = User & { id: string }; // Ensure ID is present

const defaultOptions = {
	headers: {
		'Content-Type': 'application/json',
	},
};

// Cache for user authentication data
let userCache: UserCacheData | null = null;

/**
 * Gets a cookie value by name
 * @param {string} name - Cookie name
 * @returns {string|null} Cookie value or null if not found
 */
const getCookie = (name: string): string | null => {
	const match = document.cookie.match(new RegExp('(^|;\\s*)(' + name + ')=([^;]*)'));
	return match ? match[3] : null;
};

/**
 * Handles API responses and extracts the data or throws an error
 * @param {Response} response - The fetch Response object
 * @returns {Promise<any>} The response data
 * @throws {Error} If the response indicates an error
 */
const handleApiResponse = async (response: Response) => {
	// Handle 204 No Content responses
	if (response.status === 204) {
		return null; // Or return { success: true } if preferred
	}

	const data = await response.json();
	if (!response.ok || data.success === false) {
		throw new Error(data.error?.message || 'Request failed');
	}
	return data.data; // Return the actual data payload
};

/**
 * API client for interacting with the backend
 */
const API = {
	/**
	 * Makes a request to the API with retries
	 * @param {string} endpoint - The API endpoint
	 * @param {Object} options - Fetch options
	 * @returns {Promise<any>} The response data
	 */
	async request(endpoint: string, options = {}) {
		const mergedOptions = { ...defaultOptions, ...options };
		const makeRequest = async () => {
			try {
				// Use template literal for endpoint construction
				const res = await fetch(`/api/${endpoint}`, mergedOptions);

				if (res.status === 429) {
					const retryAfter = parseInt(res.headers.get('Retry-After') || '1', 10);
					await sleep(retryAfter * 1000);
					throw new Error('Rate limited');
				}

				// Let handleApiResponse deal with response data/errors
				return handleApiResponse(res);
			} catch (error: any) {
				if (error.message) {
					error.message = `API request to ${endpoint} failed: ${error.message}`;
				}
				throw error;
			}
		};

		// Skip retries for auth-related endpoints
		const authEndpoints = ['me', 'login', 'logout', 'register', 'account', 'me/calendar-url', 'me/regenerate-calendar-token'];
		// Check if endpoint *starts* with any of these (to handle /account delete)
		if (authEndpoints.some(authEp => endpoint.startsWith(authEp))) {
			return makeRequest();
		}

		return withRetries(makeRequest);
	},

	/**
	 * Fetches all happenings for the user.
	 * @returns {Promise<LinkEntry[]>} Array of happenings.
	 */
	get: (): Promise<LinkEntry[]> =>
		withRetries(async () => {
			try {
				// Endpoint remains the same for fetching all
				return await API.request('happenings');
			} catch (error) { // Specify error type
				console.error('Error fetching events:', error);
				return []; // Return empty array on failure
			}
		}),

	/**
	 * Adds a new happening via URL. Endpoint now returns the single created entry.
	 * @param {string} url - The URL to add.
	 * @returns {Promise<LinkEntry>} The newly created happening entry.
	 */
	post: (url: string): Promise<LinkEntry> => {
		return API.request('happenings', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Deletes a happening by its ID. Endpoint now expects ID in path.
	 * Returns null on successful deletion (204 No Content).
	 * @param {string} id - The ID of the happening to delete.
	 * @returns {Promise<null>} Null on success.
	 */
	delete: async (id: string): Promise<null> => {
		try {
			// Construct endpoint with ID
			return await API.request(`happenings/${id}`, {
				method: 'DELETE',
				// No body needed for DELETE by ID
			});
		} catch (error: any) {
			console.error(`Error deleting event with ID ${id}:`, error);
			throw error; // Re-throw to allow UI handling
		}
	},

	/**
	 * Analyzes a URL. Endpoint now adds/updates and returns the single entry.
	 * @param {string} url - The URL to analyze.
	 * @returns {Promise<LinkEntry>} The resulting happening entry (created or updated).
	 */
	analyze: async (url: string): Promise<LinkEntry> => {
		return API.request('happenings/analyze', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Clears all happenings for the user. Returns null on success (204 No Content).
	 * @returns {Promise<null>} Null on success.
	 */
	clearAll: async (): Promise<null> => {
		return API.request('happenings/clear', {
			method: 'POST',
		});
	},

	/**
	 * Force clears the entire database (use with caution).
	 * @returns {Promise<any>} Backend confirmation message.
	 */
	forceClear: (): Promise<{ message: string }> =>
		API.request('happenings/force-clear', {
			method: 'POST',
		}),

	/**
	 * Updates a happening's details by ID. Endpoint expects ID in path.
	 * @param {string} id - The ID of the happening to update.
	 * @param {Partial<EntryDetails>} updates - The updates to apply.
	 * @returns {Promise<LinkEntry>} The updated happening entry.
	 */
	update: async (id: string, updates: Partial<EntryDetails>): Promise<LinkEntry> => {
		try {
			// Construct endpoint with ID
			const response = await API.request(`happenings/${id}`, {
				method: 'PATCH',
				// Body only contains updates now
				body: JSON.stringify({ updates }),
			});
			return response;
		} catch (error: any) {
			console.error(`Error updating event with ID ${id}:`, error);
			throw error; // Re-throw for UI handling
		}
	},

	/**
	 * Gets current user info.
	 * @returns {Promise<UserCacheData | { username: string, isAuthenticated: false }>} User info.
	 */
	getUser: async (): Promise<UserCacheData | { username: string, isAuthenticated: false }> => {
		// 1. Check in-memory cache
		if (userCache) {
			return userCache;
		}

		// 2. Check localStorage cache
		const savedUser = localStorage.getItem('happenings_user');
		if (savedUser) {
			try {
				const parsedUser = JSON.parse(savedUser);
				if (parsedUser && parsedUser.id && parsedUser.username && parsedUser.hasOwnProperty('isAuthenticated')) {
					userCache = parsedUser;
					return userCache as UserCacheData;
				} else {
					localStorage.removeItem('happenings_user');
					userCache = null;
				}
			} catch(e) {
				// Consider logging parsing errors silently in production if desired
				// console.warn('[API.getUser] localStorage parsing failed:', e);
				localStorage.removeItem('happenings_user');
				userCache = null;
			}
		}

		// 3. If localStorage fails, ALWAYS try calling /api/me.
		try {
			const userData = await API.request('me') as UserCacheData | null;

			if (userData?.username && userData?.id) {
				userCache = { id: userData.id, username: userData.username, isAuthenticated: true };
				localStorage.setItem('happenings_user', JSON.stringify(userCache));
				return userCache as UserCacheData;
			} else {
				localStorage.removeItem('happenings_user');
				userCache = null;
			}
		} catch (error: any) {
			// /api/me likely failed due to no/invalid cookie (e.g., 401/403)
			// We can usually ignore this error client-side as it means the user isn't logged in.
			// console.warn(`[API.getUser] /api/me request failed: ${error?.message}`);
			localStorage.removeItem('happenings_user');
				userCache = null;
		}

		// 4. If all else fails, return anonymous user
		return { username: 'anonymous', isAuthenticated: false };
	},

	/**
	 * Internal helper to update client-side user state.
	 * @param {UserCacheData | null} userData - User data from server or null to clear.
	 * @private
	 */
	_updateUserState: (userData: UserCacheData | null) => {
		userCache = null;
		if (userData && userData.id && userData.username) {
			userCache = {
				id: userData.id,
				username: userData.username,
				isAuthenticated: true,
			};
			localStorage.setItem('happenings_user', JSON.stringify(userCache));
		} else {
			localStorage.removeItem('happenings_user');
		}
	},

	/**
	 * Login with username and password.
	 * @param {string} username
	 * @param {string} password
	 * @returns {Promise<UserCacheData>} Login result including user data.
	 */
	login: async (username: string, password: string): Promise<UserCacheData> => {
		const result = await API.request('login', {
			method: 'POST',
			body: JSON.stringify({ username, password }),
		}) as UserCacheData; // Assert response type
		API._updateUserState(result);
		return result;
	},

	/**
	 * Logout current user.
	 * @returns {Promise<any>} Logout result (structure depends on backend).
	 */
	logout: async (): Promise<any> => {
		const result = await API.request('logout', {
			method: 'POST',
		});
		API._updateUserState(null);
		return result;
	},

	/**
	 * Registers a new user.
	 * @param {string} username
	 * @param {string} password
	 * @returns {Promise<UserCacheData>} Registration result including user data.
	 */
	register: async (username: string, password: string): Promise<UserCacheData> => {
		const result = await API.request('register', {
			method: 'POST',
			body: JSON.stringify({ username, password }),
		}) as UserCacheData; // Assert response type
		API._updateUserState(result);
		return result;
	},

	/**
	 * Deletes the current user account.
	 * @returns {Promise<any>} Result of account deletion.
	 */
	deleteAccount: async (): Promise<any> => {
		const result = await API.request('account', {
			method: 'DELETE',
		});
		API._updateUserState(null);
		return result;
	},

	/**
	 * Explicitly clear the user cache.
	 */
	clearUserCache: () => {
		userCache = null;
	},

	/**
	 * Gets the unique calendar subscription URL for the current user.
	 * @returns {Promise<string>} The calendar URL.
	 */
	getCalendarUrl: async (): Promise<string> => {
		const result = await API.request('me/calendar-url') as { calendarUrl: string };
		return result.calendarUrl;
	},

	/**
	 * Regenerates the calendar subscription token and returns the new URL.
	 * @returns {Promise<string>} The new calendar URL.
	 */
	regenerateCalendarToken: async (): Promise<string> => {
		const result = await API.request('me/regenerate-calendar-token', {
			method: 'POST',
		}) as { calendarUrl: string };
		return result.calendarUrl;
	},
};

export { API };
