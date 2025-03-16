import normalizeUrl from 'normalize-url';

// Common URL normalization options - shared configuration in one place
const URL_NORMALIZATION_OPTIONS = {
	stripHash: true,
	stripWWW: true,
	removeQueryParameters: [/^utm_/i, 'fbclid', 'gclid', 'dclid', 'gbraid', 'mc_cid', 'mc_eid', '_ga', 'ref', 'source', 'campaign', 'medium'],
	forceHttps: true,
	stripProtocol: false,
	removeTrailingSlash: true,
	removeSingleSlash: true,
	sortQueryParameters: true,
};

// Safe wrapper for URL operations that might throw
const safeUrlOperation = (operation, fallback = null) => {
	try {
		return operation();
	} catch {
		return fallback;
	}
};

// URL utility functions with consistent patterns
export const normalizeInstagramUrl = (url) =>
	safeUrlOperation(() => {
		const urlObj = new URL(url);
		if (!urlObj.hostname.includes('instagram.com')) return url;

		const match = urlObj.pathname.match(/\/p\/([^\/]+)/);
		return match ? `https://instagram.com/p/${match[1]}` : url;
	}, url);

export const normalizeEventUrl = (url) => safeUrlOperation(() => normalizeUrl(normalizeInstagramUrl(url), URL_NORMALIZATION_OPTIONS), url);

export const isValidUrl = (url) =>
	safeUrlOperation(() => {
		new URL(url);
		return true;
	}, false);

export const compareUrls = (url1, url2) => safeUrlOperation(() => normalizeEventUrl(url1) === normalizeEventUrl(url2), false);

export const getDomain = (url) => safeUrlOperation(() => new URL(normalizeEventUrl(url)).hostname, '');

export const getFavicon = (url, size = 32) => {
	const domain = getDomain(url);
	return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}` : '';
};

// Async utility functions
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const withRetries = async (fn, retries = 3, delay = 1000) => {
	for (let attempt = 0; attempt < retries; attempt++) {
		try {
			return await fn();
		} catch (error) {
			if (attempt < retries - 1) {
				await sleep(delay);
				continue;
			}
			throw error;
		}
	}
};
