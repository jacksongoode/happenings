import normalizeUrl from "normalize-url";

// Common URL normalization options
export const URL_NORMALIZATION_OPTIONS = {
	stripHash: true,
	stripWWW: true,
	removeQueryParameters: [
		/^utm_/i,
		"fbclid",
		"gclid",
		"dclid",
		"gbraid",
		"mc_cid",
		"mc_eid",
		"_ga",
		"ref",
		"source",
		"campaign",
		"medium",
	],
	forceHttps: true,
	stripProtocol: false,
	removeTrailingSlash: true,
	removeSingleSlash: true,
	sortQueryParameters: true,
};

/**
 * Safely performs a URL operation, returning a fallback value on error.
 * @param operation The URL operation to perform.
 * @param fallback The fallback value to return on error.
 * @returns The result of the operation or the fallback value.
 */
export const safeUrlOperation = <T>(operation: () => T, fallback: T): T => {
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
		if (!urlObj.hostname.includes("instagram.com")) return url;
		const match = urlObj.pathname.match(/\/p\/([^/]+)/);
		return match ? `https://instagram.com/p/${match[1]}/` : url; // Ensure trailing slash for consistency if needed
	}, url);

/**
 * Normalize a URL for consistent storage and comparison.
 * Tries various normalization strategies.
 * @param {string} url - The URL string to normalize.
 * @returns {string} The normalized URL.
 */
export const normalizeEventUrl = (url: string): string =>
	safeUrlOperation(() => {
		let normalized = url;
		normalized = normalizeInstagramUrl(normalized);
		normalized = normalizeUrl(normalized, URL_NORMALIZATION_OPTIONS);
		return normalized;
	}, url);

/**
 * Check if a string is a valid URL
 */
export const isValidUrl = (url: string): boolean =>
	safeUrlOperation(() => {
		new URL(url);
		// Add a check for http/https protocols if desired
		return url.startsWith("http://") || url.startsWith("https://");
	}, false);

/**
 * Compare two URLs accounting for normalization
 */
export const compareUrls = (url1: string, url2: string): boolean =>
	safeUrlOperation(
		() => normalizeEventUrl(url1) === normalizeEventUrl(url2),
		false,
	);

/**
 * Extract domain from URL
 */
export const getDomain = (url: string): string =>
	safeUrlOperation(
		() => new URL(normalizeEventUrl(url)).hostname.replace(/^www\./, ""),
		"",
	); // Also strip www. here

/**
 * Check if URL is an Instagram URL
 */
export const isInstagramUrl = (url: string): boolean =>
	safeUrlOperation(() => getDomain(url) === "instagram.com", false);

/**
 * Determines an appropriate Referer header for a given target URL to improve scraping success.
 * @param {string} targetUrl - The URL of the page being fetched.
 * @returns {string | null} An appropriate referer URL, or null if it cannot be determined.
 */
export const determineReferer = (targetUrl: string): string | null => {
	try {
		const { origin, hostname } = new URL(targetUrl);
		if (
			hostname.includes("instagram.com") ||
			hostname.includes("cdninstagram.com")
		) {
			return "https://www.instagram.com/";
		}
		if (origin.startsWith("http")) {
			return `${origin}/`;
		}
	} catch (_e) {
		// Silent fail for malformed URLs
	}
	return null;
};

/**
 * Helper to check if a URL is a direct image URL by its path extension.
 * @param url The URL string to check.
 * @returns True if the URL path ends with a common image extension, false otherwise.
 */
export const isDirectImageUrl = (url: string): boolean => {
	try {
		const path = new URL(url).pathname.toLowerCase();
		return /\.(jpg|jpeg|png|gif|webp|svg)$/.test(path);
	} catch (_e) {
		return false; // Invalid URL
	}
};

/**
 * Converts a MIME type string to a common file extension.
 * @param mimeType The MIME type string (e.g., "image/jpeg").
 * @returns The corresponding file extension (e.g., "jpg") or "bin" if not recognized or null.
 */
export const getMimeTypeExtension = (
	mimeType: string | null | undefined,
): string => {
	if (!mimeType) return "bin";
	const parts = mimeType.split("/");
	if (parts.length === 2 && parts[0] === "image") {
		const subType = parts[1].toLowerCase();
		if (subType === "jpeg") return "jpg";
		if (["png", "gif", "webp", "svg+xml"].includes(subType)) {
			return subType.replace("+xml", "");
		}
	}
	return "bin";
};

/**
 * Check if a URL is safe to fetch from our infrastructure.
 * Prevents SSRF by blocking local/internal addresses.
 */
export const isSafeUrl = (url: string): boolean => {
	try {
		const u = new URL(url);
		if (u.protocol !== "http:" && u.protocol !== "https:") return false;

		const h = u.hostname.toLowerCase();

		// Basic blocklist for local/internal hostnames
		if (
			h === "localhost" ||
			h === "0.0.0.0" ||
			h.endsWith(".local") ||
			h.endsWith(".internal")
		) {
			return false;
		}

		// IPv4 Private & Reserved Ranges
		// 127.0.0.0/8 (Loopback)
		if (h === "127.0.0.1" || h.startsWith("127.")) return false;

		// 10.0.0.0/8 (Private)
		if (h.startsWith("10.")) return false;

		// 172.16.0.0/12 (Private)
		if (h.startsWith("172.")) {
			const parts = h.split(".");
			const secondOctet = Number.parseInt(parts[1], 10);
			if (secondOctet >= 16 && secondOctet <= 31) return false;
		}

		// 192.168.0.0/16 (Private)
		if (h.startsWith("192.168.")) return false;

		// 169.254.0.0/16 (Link-local)
		if (h.startsWith("169.254.")) return false;

		// 100.64.0.0/10 (CGNAT)
		if (h.startsWith("100.")) {
			const parts = h.split(".");
			const secondOctet = Number.parseInt(parts[1], 10);
			if (secondOctet >= 64 && secondOctet <= 127) return false;
		}

		// IPv6 Local/Private
		if (h === "::1" || h.startsWith("fe80:") || h.startsWith("fd"))
			return false;

		return true;
	} catch {
		return false;
	}
};
