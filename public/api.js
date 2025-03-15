/*
 * This module encapsulates all API functions for interacting with the backend
 */

import { sleep, withRetries } from './helpers.js';

const defaultOptions = {
	headers: {
		'Content-Type': 'application/json',
	},
};

// Cache for user authentication data
let userCache = null;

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
			const res = await fetch(`/api/${endpoint}`, mergedOptions);
			if (res.status === 429) {
				const retryAfter = parseInt(res.headers.get('Retry-After') || '1', 10);
				await sleep(retryAfter * 1000);
				throw new Error('Rate limited');
			}
			return handleApiResponse(res);
		};

		// Skip retries for auth-related endpoints
		const authEndpoints = ['me', 'login', 'logout', 'register'];
		if (authEndpoints.includes(endpoint)) {
			return makeRequest();
		}

		return withRetries(makeRequest);
	},

	/**
	 * Fetches all events
	 * @returns {Promise<Array>} Array of events
	 */
	get: () =>
		withRetries(async () => {
			try {
				return await API.request('events');
			} catch (error) {
				console.error('Error fetching events:', error);
				return [];
			}
		}),

	/**
	 * Adds a new event
	 * @param {string} url - The URL to add
	 * @returns {Promise<Array>} Updated array of events
	 */
	post: async (url) => {
		return API.request('events', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Deletes an event
	 * @param {string} url - The URL to delete
	 * @returns {Promise<Array>} Updated array of events
	 */
	delete: async (url) => {
		try {
			return await API.request('events', {
				method: 'DELETE',
				body: JSON.stringify({ url }),
			});
		} catch (error) {
			console.error('Error deleting event:', error);
			return [];
		}
	},

	/**
	 * Analyzes a URL for event details
	 * @param {string} url - The URL to analyze
	 * @returns {Promise<Array>} Updated array of events with analysis
	 */
	analyze: async (url) => {
		return API.request('events/analyze', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Clears all events
	 * @returns {Promise<Array>} Empty array
	 */
	clearAll: async () => {
		return API.request('events/clear', {
			method: 'POST',
		});
	},

	/**
	 * Force clears the entire database
	 * @returns {Promise<Object>} Reset confirmation
	 */
	forceClear: () =>
		API.request('events/force-clear', {
			method: 'POST',
		}),

	/**
	 * Updates an event's details
	 * @param {string} url - The URL to update
	 * @param {Object} updates - The updates to apply
	 * @returns {Promise<Array>} Updated array of events
	 */
	update: async (url, updates) => {
		try {
			const response = await API.request('events', {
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

		// Try server once (no retries)
		try {
			const userData = await API.request('me');
			if (userData?.username && userData.username !== 'anonymous') {
				userCache = { ...userData, isAuthenticated: true };
				localStorage.setItem('happenings_user', JSON.stringify(userCache));
				return userCache;
			}
		} catch (error) {
			// Expected after logout - silently fail
		}

		// Default to anonymous
		return { username: 'anonymous', isAuthenticated: false };
	},

	/**
	 * Updates user state after authentication changes
	 * @param {Object|null} userData - User data from server or null to clear
	 * @private
	 */
	_updateUserState: (userData) => {
		// Clear cache
		userCache = null;

		if (userData?.username) {
			// Store authenticated user
			userCache = { ...userData, isAuthenticated: true };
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
};

export { API };
