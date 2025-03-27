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
// Use a generic type T for the return value and fallback
const safeUrlOperation = <T>(operation: () => T, fallback: T): T => {
	try {
		return operation();
	} catch {
		return fallback;
	}
};

// URL utility functions with consistent patterns
export const normalizeInstagramUrl = (url: string): string =>
	safeUrlOperation(() => {
		const urlObj = new URL(url);
		if (!urlObj.hostname.includes('instagram.com')) return url;

		const match = urlObj.pathname.match(/\/p\/([^\/]+)/);
		return match ? `https://instagram.com/p/${match[1]}` : url;
	}, url);

export const normalizeEventUrl = (url: string): string =>
	safeUrlOperation(() => normalizeUrl(normalizeInstagramUrl(url), URL_NORMALIZATION_OPTIONS), url);

export const isValidUrl = (url: string): boolean =>
	safeUrlOperation(() => {
		new URL(url);
		return true;
	}, false);

export const compareUrls = (url1: string, url2: string): boolean =>
	safeUrlOperation(() => normalizeEventUrl(url1) === normalizeEventUrl(url2), false);

export const getDomain = (url: string): string =>
	safeUrlOperation(() => new URL(normalizeEventUrl(url)).hostname, '');

export const getFavicon = (url: string, size = 32): string => {
	const domain = getDomain(url);
	return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}` : '';
};

// Define Entry type (or import if defined elsewhere)
// Ensure this matches the structure used in app.ts
// Export the type so app.ts can import it
export type Entry = { url: string; details: { sortDateTime?: string } | null };

/**
 * Sorts an array of Entry objects by their sortDateTime property (ascending).
 * Entries without a valid date are sorted to the end.
 * @param entries - Array of Entry objects
 * @returns A new, sorted array of Entry objects
 */
export function sortEntries(entries: Entry[]): Entry[] {
	return [...entries].sort((a, b) => {
		// Use a very late date for entries without details or sortDateTime
		const dateA = a.details?.sortDateTime || '9999-12-31T23:59:59';
		const dateB = b.details?.sortDateTime || '9999-12-31T23:59:59';
		// Compare dates lexicographically (ISO 8601 format ensures correctness)
		return dateA.localeCompare(dateB);
	});
}

// Async utility functions
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const withRetries = async <T>(fn: () => Promise<T>, retries = 3, delay = 1000): Promise<T | undefined> => {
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
	return undefined;
};
