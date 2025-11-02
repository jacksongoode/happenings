// Import shared utilities and types

import type { LinkEntry } from "../../common/types";
import {
	compareUrls,
	getDomain,
	isValidUrl,
	normalizeEventUrl,
	normalizeInstagramUrl,
} from "../../common/utils/url-utils";

// Re-export shared functions needed directly by other client modules
export {
	normalizeInstagramUrl,
	normalizeEventUrl,
	isValidUrl,
	compareUrls,
	getDomain,
};
// Re-export shared types
export type { LinkEntry };

/**
 * Determines the appropriate URL for an image, using proxy for Instagram images.
 * @param {string} imageUrl - The original image URL.
 * @returns {string} The URL to use (either proxied or direct).
 */
export const getImageProxyUrl = (imageUrl: string): string => {
	if (!imageUrl) return "";

	// Don't proxy local images or blob URLs
	if (
		imageUrl.startsWith("/images/") ||
		imageUrl.startsWith("blob:") ||
		!imageUrl.startsWith("http")
	) {
		return imageUrl;
	}

	// Use proxy for Instagram CDN images
	try {
		const hostname = new URL(imageUrl).hostname;
		if (
			hostname.includes("instagram.com") ||
			hostname.includes("cdninstagram.com")
		) {
			return `/api/proxy?url=${encodeURIComponent(imageUrl)}`;
		}
	} catch {
		// Invalid URL, return as-is
	}

	return imageUrl;
};

/**
 * Gets favicon URL that points to our backend service.
 * @param {string} url - Website URL to get favicon for.
 * @returns {string} The URL to the backend favicon service, or empty string if no domain.
 */
export const getFavicon = (url: string): string => {
	const domain = getDomain(url);
	// This URL will be used in <img src="...">.
	// The backend at /api/favicon must serve an image directly or a data URL.
	return domain ? `/api/favicon?domain=${encodeURIComponent(domain)}` : "";
};

/**
 * Sorts an array of Entry objects by their sortDateTime property (ascending)
 * @param {LinkEntry[]} entries - Entries to sort
 * @returns {LinkEntry[]} Sorted entries array
 */
export function sortEntries(entries: LinkEntry[]): LinkEntry[] {
	return [...entries].sort((a, b) => {
		const dateA = a.details?.sortDateTime || "9999-12-31T23:59:59";
		const dateB = b.details?.sortDateTime || "9999-12-31T23:59:59";
		return dateA.localeCompare(dateB);
	});
}

/**
 * Creates a promise that resolves after specified milliseconds
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>} Promise that resolves after the timeout
 */
export const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executes a function with retry capability
 * @param {Function} fn - Async function to execute
 * @param {number} retries - Number of retry attempts
 * @param {number} delay - Milliseconds between retries
 * @returns {Promise<T|undefined>} Result of the function or undefined
 */
export const withRetries = async <T>(
	fn: () => Promise<T>,
	retries = 3,
	delay = 1000,
): Promise<T | undefined> => {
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

/**
 * Handles a paste event on an input field to check for image data.
 * If an image is found, it calls the provided callback with the image File.
 * @param event The ClipboardEvent.
 * @param photoHandlerCallback A function to call if an image file is found.
 * @returns True if an image was handled, false otherwise (allowing default paste).
 */
export async function handleDirectPasteImage(
	event: ClipboardEvent,
	photoHandlerCallback: (file: File) => Promise<void>,
): Promise<boolean> {
	if (event.clipboardData?.items) {
		for (const item of event.clipboardData.items) {
			if (item.kind === "file" && item.type.startsWith("image/")) {
				const file = item.getAsFile();
				if (file) {
					event.preventDefault(); // Prevent default text paste
					await photoHandlerCallback(file);
					return true; // Image handled
				}
			}
		}
	}
	return false; // No image handled, allow default paste
}
