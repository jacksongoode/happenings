/*
 * This module encapsulates all API functions
 */

import { sleep, withRetries } from './helpers.js';

const defaultOptions = {
	headers: {
		'Content-Type': 'application/json',
	},
};

const handleApiResponse = async (response) => {
	const data = await response.json();
	if (!response.ok) {
		throw new Error(data.details || data.error || 'Request failed');
	}
	return data;
};

const API = {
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

	get: () => withRetries(async () => {
		try {
			const response = await API.request('links');
			if (Array.isArray(response)) return response;
			if (response?.entries && Array.isArray(response.entries)) return response.entries;
			return [];
		} catch (error) {
			console.error('Error fetching links:', error);
			return [];
		}
	}),

	post: async (url) => {
		const response = await API.request('links', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
		return response?.entries || [];
	},

	delete: async (url) => {
		try {
			const response = await API.request('links', {
				method: 'DELETE',
				body: JSON.stringify({ url }),
			});
			return response?.entries || [];
		} catch (error) {
			console.error('Error deleting link:', error);
			return [];
		}
	},

	analyze: async (url) => {
		const response = await API.request('analyze', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
		return response?.entries || [];
	},

	clearAll: async () => {
		const response = await API.request('links/clear', {
			method: 'POST'
		});
		return response?.entries || [];
	},

	forceClear: () => API.request('links/force-clear', {
		method: 'POST'
	}),

	update: async (url, updates) => {
		const response = await API.request('links', {
			method: 'PATCH',
			body: JSON.stringify({ url, updates }),
		});
		return response?.entries || [];
	},
};

export { API };
