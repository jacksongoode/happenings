import normalizeUrl from 'normalize-url';

// Common URL normalization options - kept in sync with client-side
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
const safeUrlOperation = <T>(operation: () => T, fallback: T): T => {
	try {
		return operation();
	} catch {
		return fallback;
	}
};

/**
 * Normalize Instagram URLs to a consistent format
 */
export const normalizeInstagramUrl = (url: string): string =>
	safeUrlOperation(() => {
		const urlObj = new URL(url);
		if (!urlObj.hostname.includes('instagram.com')) return url;

		const match = urlObj.pathname.match(/\/p\/([^\/]+)/);
		return match ? `https://instagram.com/p/${match[1]}` : url;
	}, url);

/**
 * Normalize any event URL for consistent storage and comparison
 */
export const normalizeEventUrl = (url: string): string =>
	safeUrlOperation(() => normalizeUrl(normalizeInstagramUrl(url), URL_NORMALIZATION_OPTIONS), url);

/**
 * Check if a string is a valid URL
 */
export const isValidUrl = (url: string): boolean =>
	safeUrlOperation(() => {
		new URL(url);
		return true;
	}, false);

/**
 * Compare two URLs accounting for normalization
 */
export const compareUrls = (url1: string, url2: string): boolean =>
	safeUrlOperation(() => normalizeEventUrl(url1) === normalizeEventUrl(url2), false);

/**
 * Extract domain from URL
 */
export const getDomain = (url: string): string => safeUrlOperation(() => new URL(normalizeEventUrl(url)).hostname, '');

/**
 * Check if URL is an Instagram URL
 */
export const isInstagramUrl = (url: string): boolean =>
	safeUrlOperation(() => {
		const { hostname } = new URL(url);
		return hostname.replace('www.', '') === 'instagram.com';
	}, false);
