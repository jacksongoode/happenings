import normalizeUrl from "normalize-url";
import { normalizeInstagramUrl } from "../../common/utils/url";

export * from "../../common/utils/url";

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
 * Full URL normalization using external library.
 * Use this on the backend.
 */
export const normalizeEventUrlFull = (url: string): string => {
	try {
		let normalized = normalizeInstagramUrl(url);
		normalized = normalizeUrl(normalized, URL_NORMALIZATION_OPTIONS);
		return normalized;
	} catch {
		return url;
	}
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
		if (h === "127.0.0.1" || h.startsWith("127.")) return false;
		if (h.startsWith("10.")) return false;
		if (h.startsWith("172.")) {
			const parts = h.split(".");
			const secondOctet = Number.parseInt(parts[1], 10);
			if (secondOctet >= 16 && secondOctet <= 31) return false;
		}
		if (h.startsWith("192.168.")) return false;
		if (h.startsWith("169.254.")) return false;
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

/**
 * Determines an appropriate Referer header for a given target URL to improve scraping success.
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
	} catch {
		// Silent fail for malformed URLs
	}
	return null;
};

/**
 * Converts a MIME type string to a common file extension.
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
