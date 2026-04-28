/**
 * Shared URL utilities.
 * Heavy dependencies like 'normalize-url' are avoided here to keep the frontend bundle small.
 */

/**
 * Check if a string is a valid HTTP/HTTPS URL.
 */
export const isValidUrl = (url: string): boolean => {
	try {
		const u = new URL(url);
		return u.protocol === "http:" || u.protocol === "https:";
	} catch {
		return false;
	}
};

/**
 * Extract clean domain from URL.
 */
export const getDomain = (url: string): string => {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
};

/**
 * Check if URL is an Instagram URL.
 */
export const isInstagramUrl = (url: string): boolean =>
	getDomain(url) === "instagram.com";

/**
 * Check if URL is a Resident Advisor event URL.
 */
export const isRaUrl = (url: string): boolean => getDomain(url) === "ra.co";

/**
 * Check if URL is an Eventbrite event URL.
 */
export const isEventbriteUrl = (url: string): boolean =>
	getDomain(url) === "eventbrite.com";

/**
 * Check if URL is a Luma event URL.
 */
export const isLumaUrl = (url: string): boolean => getDomain(url) === "lu.ma";

/**
 * Check if URL is a Meetup event URL.
 */
export const isMeetupUrl = (url: string): boolean =>
	getDomain(url) === "meetup.com";

/**
 * Check if URL is a Partiful event URL.
 */
export const isPartifulUrl = (url: string): boolean =>
	getDomain(url) === "partiful.com";

/**
 * Normalize Instagram URLs to a consistent format.
 */
export const normalizeInstagramUrl = (url: string): string => {
	try {
		const u = new URL(url);
		if (!u.hostname.includes("instagram.com")) return url;
		const match = u.pathname.match(/\/p\/([^/]+)/);
		return match ? `https://instagram.com/p/${match[1]}/` : url;
	} catch {
		return url;
	}
};

/**
 * Lightweight normalization for the frontend.
 * Strips tracking params, ensures HTTPS, and removes WWW.
 */
export const normalizeEventUrl = (url: string): string => {
	try {
		const u = new URL(url);
		if (u.hostname.includes("instagram.com")) return normalizeInstagramUrl(url);

		u.protocol = "https:";
		u.hostname = u.hostname.replace(/^www\./, "");
		u.hash = "";
		if (u.pathname.endsWith("/") && u.pathname.length > 1) {
			u.pathname = u.pathname.slice(0, -1);
		}
		// Remove common tracking parameters
		const params = u.searchParams;
		const toRemove = [
			"utm_source",
			"utm_medium",
			"utm_campaign",
			"utm_term",
			"utm_content",
			"fbclid",
			"gclid",
		];
		toRemove.forEach((p) => params.delete(p));
		return u.toString();
	} catch {
		return url;
	}
};

/**
 * Compare two URLs accounting for basic normalization.
 */
export const compareUrls = (url1: string, url2: string): boolean =>
	normalizeEventUrl(url1) === normalizeEventUrl(url2);

/**
 * Basic extension check for images.
 */
export const isDirectImageUrl = (url: string): boolean => {
	try {
		return /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(new URL(url).pathname);
	} catch {
		return false;
	}
};

/**
 * Safely parses JSON, returning null on failure instead of throwing.
 */
export function safeJsonParse<T>(value: string | null | undefined): T | null {
	if (value == null || value === "") return null;
	try {
		return JSON.parse(value) as T;
	} catch {
		return null;
	}
}
