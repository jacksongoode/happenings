// Import shared utilities and types
import { getDomain } from '../../common/utils/url-utils'; // Import only what's needed here
import type { LinkEntry } from '../../common/types'; // Import the shared type

// Re-export shared functions needed directly by other client modules (like app.ts)
export { normalizeInstagramUrl, normalizeEventUrl, isValidUrl, compareUrls, getDomain } from '../../common/utils/url-utils';
// Re-export shared types
export type { LinkEntry };

// Client-specific Favicon utility (uses imported getDomain)
export const getFavicon = (url: string, size = 32): string => {
	const domain = getDomain(url); // Uses imported getDomain
	return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}` : '';
};

// Client-specific sorting utility (uses imported Entry type)
/**
 * Sorts an array of Entry objects by their sortDateTime property (ascending).
 * Entries without a valid date are sorted to the end.
 */
export function sortEntries(entries: LinkEntry[]): LinkEntry[] {
	return [...entries].sort((a, b) => {
		const dateA = a.details?.sortDateTime || '9999-12-31T23:59:59';
		const dateB = b.details?.sortDateTime || '9999-12-31T23:59:59';
		return dateA.localeCompare(dateB);
	});
}

// Client-specific Async utility functions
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
