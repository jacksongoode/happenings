/*
 * This module encapsulates all API functions for interacting with the backend
 */

import { sleep, withRetries } from './helpers.js';

const defaultOptions = {
	headers: {
		'Content-Type': 'application/json',
	},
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
			const res = await fetch(`/api/${endpoint}`, mergedOptions);
			if (res.status === 429) {
				const retryAfter = parseInt(res.headers.get('Retry-After') || '1', 10);
				await sleep(retryAfter * 1000);
				throw new Error('Rate limited');
			}
			return handleApiResponse(res);
		};

		return withRetries(makeRequest);
	},

	/**
	 * Fetches all links
	 * @returns {Promise<Array>} Array of links
	 */
	get: () =>
		withRetries(async () => {
			try {
				return await API.request('links');
			} catch (error) {
				console.error('Error fetching links:', error);
				return [];
			}
		}),

	/**
	 * Adds a new link
	 * @param {string} url - The URL to add
	 * @returns {Promise<Array>} Updated array of links
	 */
	post: async (url) => {
		return API.request('links', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Deletes a link
	 * @param {string} url - The URL to delete
	 * @returns {Promise<Array>} Updated array of links
	 */
	delete: async (url) => {
		try {
			return await API.request('links', {
				method: 'DELETE',
				body: JSON.stringify({ url }),
			});
		} catch (error) {
			console.error('Error deleting link:', error);
			return [];
		}
	},

	/**
	 * Analyzes a URL for event details
	 * @param {string} url - The URL to analyze
	 * @returns {Promise<Array>} Updated array of links with analysis
	 */
	analyze: async (url) => {
		return API.request('analyze', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},

	/**
	 * Clears all links
	 * @returns {Promise<Array>} Empty array
	 */
	clearAll: async () => {
		return API.request('links/clear', {
			method: 'POST',
		});
	},

	/**
	 * Force clears the entire database
	 * @returns {Promise<Object>} Reset confirmation
	 */
	forceClear: () =>
		API.request('links/force-clear', {
			method: 'POST',
		}),

	/**
	 * Updates a link's details
	 * @param {string} url - The URL to update
	 * @param {Object} updates - The updates to apply
	 * @returns {Promise<Array>} Updated array of links
	 */
	update: async (url, updates) => {
		return API.request('links', {
			method: 'PATCH',
			body: JSON.stringify({ url, updates }),
		});
	},
};

export { API };
