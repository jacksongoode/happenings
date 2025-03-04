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
		const response = await API.request('links');
		if (!response.success || !Array.isArray(response.entries)) {
			throw new Error('Invalid response format from server');
		}
		return response.entries;
	}),

	post: (url) => API.request('links', {
		method: 'POST',
		body: JSON.stringify({ url }),
	}),

	delete: (url) => API.request('links', {
		method: 'DELETE',
		body: JSON.stringify({ url }),
	}),

	analyze: (url) => API.request('analyze', {
		method: 'POST',
		body: JSON.stringify({ url }),
	}),

	clearAll: () => API.request('links/clear', {
		method: 'POST'
	}),

	forceClear: () => API.request('links/force-clear', {
		method: 'POST'
	}),

	update: (url, updates) => API.request('links', {
		method: 'PATCH',
		body: JSON.stringify({ url, updates }),
	}),
};

export { API };
