// Import shared utilities and types
import { getDomain, isValidUrl, normalizeInstagramUrl, normalizeEventUrl, compareUrls } from '../../common/utils/url-utils';
import type { LinkEntry } from '../../common/types';

// Re-export shared functions needed directly by other client modules
export { normalizeInstagramUrl, normalizeEventUrl, isValidUrl, compareUrls, getDomain };
// Re-export shared types
export type { LinkEntry };

/**
 * Gets favicon URL for a website
 * @param {string} url - Website URL
 * @param {number} size - Icon size in pixels
 * @returns {string} Favicon URL
 */
export const getFavicon = (url: string, size = 32): string => {
	const domain = getDomain(url);
	return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}` : '';
};

/**
 * Sorts an array of Entry objects by their sortDateTime property (ascending)
 * @param {LinkEntry[]} entries - Entries to sort
 * @returns {LinkEntry[]} Sorted entries array
 */
export function sortEntries(entries: LinkEntry[]): LinkEntry[] {
	return [...entries].sort((a, b) => {
		const dateA = a.details?.sortDateTime || '9999-12-31T23:59:59';
		const dateB = b.details?.sortDateTime || '9999-12-31T23:59:59';
		return dateA.localeCompare(dateB);
	});
}

/**
 * Creates a promise that resolves after specified milliseconds
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>} Promise that resolves after the timeout
 */
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executes a function with retry capability
 * @param {Function} fn - Async function to execute
 * @param {number} retries - Number of retry attempts
 * @param {number} delay - Milliseconds between retries
 * @returns {Promise<T|undefined>} Result of the function or undefined
 */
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
