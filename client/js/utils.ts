import { EVENT_CONSTANTS } from "../../common/constants";
import type { LinkEntry } from "../../common/types";
import { retry } from "../../common/utils/retry";
import {
	compareUrls,
	getDomain,
	isValidUrl,
	normalizeEventUrl,
	normalizeInstagramUrl,
} from "../../common/utils/url";

// Re-export shared functions needed directly by other client modules
export {
	normalizeInstagramUrl,
	normalizeEventUrl,
	isValidUrl,
	compareUrls,
	getDomain,
	retry as withRetries,
};
// Re-export shared types
export type { LinkEntry };

/**
 * Creates a promise that resolves after specified milliseconds
 */
export const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Determines the appropriate URL for an image, using proxy for external images to avoid CORS.
 */
export const getImageProxyUrl = (imageUrl: string): string => {
	if (!imageUrl) return "";

	// Don't proxy if it's already a relative path, blob, data URL, or our own domain
	if (
		imageUrl.startsWith("/") ||
		imageUrl.startsWith("blob:") ||
		imageUrl.startsWith("data:") ||
		imageUrl.startsWith(window.location.origin)
	) {
		return imageUrl;
	}

	return `/api/proxy?url=${encodeURIComponent(imageUrl)}`;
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
 * Syncs the 'dark' class from the document root to a specific element.
 * Useful for top-layer elements (dialogs/popovers) that don't inherit classes normally.
 */
export const syncTheme = (el: HTMLElement) => {
	el.classList.toggle(
		"dark",
		document.documentElement.classList.contains("dark"),
	);
};

/**
 * Sorts an array of Entry objects by their sortDateTime property (ascending)
 * @param {LinkEntry[]} entries - Entries to sort
 * @returns {LinkEntry[]} Sorted entries array
 */
export function sortEntries(entries: LinkEntry[]): LinkEntry[] {
	return [...entries].sort((a, b) => {
		const dateA = a.details?.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE;
		const dateB = b.details?.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE;
		return dateA.localeCompare(dateB);
	});
}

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

/**
 * Helper to get a DOM element and throw a clear error if not found.
 * Reduces repetitive null checks for essential UI elements.
 */
export function getRequiredElement<T extends HTMLElement>(id: string): T {
	const element = document.getElementById(id) as T | null;
	if (!element) {
		throw new Error(`Required element with ID "${id}" not found.`);
	}
	return element;
}
