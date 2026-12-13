import { EVENT_CONSTANTS } from "../../common/constants";
import type { LinkEntry } from "../../common/types";
import {
	compareUrls,
	getDomain,
	isValidUrl,
	normalizeEventUrl,
} from "../../common/utils/url";

/** Keeps a CSS variable on <html> equal to an element's height, for positioning against it. */
export const trackHeight = (el: HTMLElement | null, prop: string) =>
	el &&
	new ResizeObserver(() =>
		document.documentElement.style.setProperty(prop, `${el.offsetHeight}px`),
	).observe(el);

// Re-export shared functions needed directly by other client modules
export { normalizeEventUrl, isValidUrl, compareUrls, getDomain };
// Re-export shared types
export type { LinkEntry };

/**
 * Routes external images through our proxy to avoid CORS.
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

export const getFavicon = (url: string): string => {
	const domain = getDomain(url);
	return domain ? `/images/favicons/${domain}` : "";
};

export function formatFileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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
