/*
 * This module encapsulates all API functions for interacting with the backend
 */

import { sleep, withRetries } from './utils';

// Define type for user cache
type UserCacheData = {
	id: string;
	username: string;
	isAuthenticated: boolean;
	// Add other relevant fields if needed from API response
};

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
const getCookie = (name) => {
	const match = document.cookie.match(new RegExp('(^|;\\s*)(' + name + ')=([^;]*)'));
	return match ? match[3] : null;
};

/**
 * Handles API responses and extracts the data or throws an error
 * @param {Response} response - The fetch Response object
 * @returns {Promise<any>} The response data
 * @throws {Error} If the response indicates an error
 */
const handleApiResponse = async (response) => {
	const data = await response.json();
	if (!response.ok || data.success === false) {
		throw new Error(data.error?.message || 'Request failed');
	}
	return data.data;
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
	async request(endpoint, options = {}) {
		const mergedOptions = { ...defaultOptions, ...options };
		const makeRequest = async () => {
			try {
				const res = await fetch(`/api/${endpoint}`, mergedOptions);

				if (res.status === 429) {
					const retryAfter = parseInt(res.headers.get('Retry-After') || '1', 10);
					await sleep(retryAfter * 1000);
					throw new Error('Rate limited');
				}

				return handleApiResponse(res);
			} catch (error) {
				// Add endpoint info to the error for better debugging
				if (error.message) {
					error.message = `API request to ${endpoint} failed: ${error.message}`;
				}
				throw error;
			}
		};

		// Skip retries for auth-related endpoints
		const authEndpoints = ['me', 'login', 'logout', 'register'];
		if (authEndpoints.includes(endpoint)) {
			return makeRequest();
		}

		return withRetries(makeRequest);
	},

	/**
	 * Fetches all happenings
	 * @returns {Promise<Array>} Array of happenings
	 */
	get: () =>
		withRetries(async () => {
			try {
				return await API.request('happenings');
			} catch (error) {
				console.error('Error fetching events:', error);
				return [];
			}
		}),

	/**
	 * Adds a new happening
	 * @param {string} url - The URL to add
	 * @returns {Promise<Array>} Updated array of happenings
	 */
	post: async (url) => {
		return API.request('happenings', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Deletes a happening
	 * @param {string} url - The URL to delete
	 * @returns {Promise<Array>} Updated array of happenings
	 */
	delete: async (url) => {
		try {
			return await API.request('happenings', {
				method: 'DELETE',
				body: JSON.stringify({ url }),
			});
		} catch (error) {
			console.error('Error deleting event:', error);
			return [];
		}
	},

	/**
	 * Analyzes a URL for happening details
	 * @param {string} url - The URL to analyze
	 * @returns {Promise<Array>} Updated array of happenings with analysis
	 */
	analyze: async (url) => {
		return API.request('happenings/analyze', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Clears all happenings
	 * @returns {Promise<Array>} Empty array
	 */
	clearAll: async () => {
		return API.request('happenings/clear', {
			method: 'POST',
			// No body needed for this endpoint
		});
	},

	/**
	 * Force clears the entire database
	 * @returns {Promise<Object>} Reset confirmation
	 */
	forceClear: () =>
		API.request('happenings/force-clear', {
			method: 'POST',
		}),

	/**
	 * Updates a happening's details
	 * @param {string} url - The URL to update
	 * @param {Object} updates - The updates to apply
	 * @returns {Promise<Array>} Updated array of happenings
	 */
	update: async (url, updates) => {
		try {
			const response = await API.request('happenings', {
				method: 'PATCH',
				body: JSON.stringify({ url, updates }),
			});
			return response;
		} catch (error) {
			console.error('Error updating event:', error);
			throw error; // Re-throw to allow proper error handling in UI
		}
	},

	/**
	 * Gets current user info
	 * @returns {Promise<Object>} User info
	 */
	getUser: async () => {
		// Return cached user if available
		if (userCache) return userCache;

		// Check localStorage first
		const savedUser = localStorage.getItem('happenings_user');
		if (savedUser) {
			try {
				userCache = JSON.parse(savedUser);
				return userCache;
			} catch {
				localStorage.removeItem('happenings_user');
			}
		}

		// Check for valid session cookie before making API call
		const sessionToken = getCookie('happenings_session');
		if (sessionToken && sessionToken.length > 10) {
			// Only call the API if there's a seemingly valid session token
			try {
				const userData = await API.request('me');
				if (userData?.username && userData?.id) {
					userCache = { id: userData.id, username: userData.username, isAuthenticated: true };
					localStorage.setItem('happenings_user', JSON.stringify(userCache));
					return userCache;
				}
			} catch (error) {
				// Clear potentially invalid data
				localStorage.removeItem('happenings_user');
			}
		}

		// Default to anonymous
		return { username: 'anonymous', isAuthenticated: false };
	},

	/**
	 * Updates user state after authentication changes
	 * @param {Object|null} userData - User data from server or null to clear
	 * @private
	 */
	_updateUserState: (userData: (UserCacheData & { id: string; username: string }) | null) => {
		// Always clear existing cache first
		userCache = null;

		// Simplify check: If userData exists, type signature guarantees id and username are present.
		if (userData) {
			// Store authenticated user with consistent structure
			userCache = {
				id: userData.id, // Include id
				username: userData.username,
				isAuthenticated: true,
			};
			localStorage.setItem('happenings_user', JSON.stringify(userCache));
		} else {
			// Clear localStorage on logout/deletion
			localStorage.removeItem('happenings_user');
		}
	},

	/**
	 * Login with username and password
	 * @param {string} username - The username
	 * @param {string} password - The emoji password
	 * @returns {Promise<Object>} Login result
	 */
	login: async (username, password) => {
		const result = await API.request('login', {
			method: 'POST',
			body: JSON.stringify({ username, password }),
		});

		API._updateUserState(result);
		return result;
	},

	/**
	 * Logout current user
	 * @returns {Promise<Object>} Logout result
	 */
	logout: async () => {
		const result = await API.request('logout', {
			method: 'POST',
		});

		API._updateUserState(null);
		return result;
	},

	/**
	 * Registers a new user
	 * @param {string} username - The username
	 * @param {string} password - The emoji password
	 * @returns {Promise<Object>} Registration result
	 */
	register: async (username, password) => {
		const result = await API.request('register', {
			method: 'POST',
			body: JSON.stringify({ username, password }),
		});

		API._updateUserState(result);
		return result;
	},

	/**
	 * Deletes the current user account
	 * @returns {Promise<Object>} Result of account deletion
	 */
	deleteAccount: async () => {
		const result = await API.request('account', {
			method: 'DELETE',
		});

		API._updateUserState(null);
		return result;
	},

	/**
	 * Explicitly clear the user cache
	 */
	clearUserCache: () => {
		userCache = null;
	},

	/**
	 * Gets the unique calendar subscription URL for the current user
	 * @returns {Promise<string>} The calendar URL
	 */
	getCalendarUrl: async () => {
		// This endpoint requires authentication, which is handled by the cookie
		const result = await API.request('me/calendar-url');
		return result.calendarUrl; // Assuming API returns { calendarUrl: '...' }
	},

	/**
	 * Regenerates the calendar subscription token and returns the new URL
	 * @returns {Promise<string>} The new calendar URL
	 */
	regenerateCalendarToken: async () => {
		const result = await API.request('me/regenerate-calendar-token', {
			method: 'POST',
		});
		return result.calendarUrl;
	},
};

export { API };
