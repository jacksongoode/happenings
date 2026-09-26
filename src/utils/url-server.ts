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
 * Full URL normalization using external library (backend only).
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

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Cheap defense-in-depth check before fetching a user-supplied URL.
 *
 * Cloudflare Workers already refuse to fetch private/loopback/disallowed IPs —
 * including DNS rebinding and redirect targets, since the runtime validates the
 * resolved address ("resolves to a local or disallowed IP"). So this is not the
 * primary protection. We reject IP literals generically instead of enumerating
 * private ranges: real event/image sources are always hostnames, and any
 * hand-maintained range or DNS-rebinding list would be incomplete anyway.
 */
export const isSafeUrl = (url: string): boolean => {
	try {
		const u = new URL(url);
		if (u.protocol !== "http:" && u.protocol !== "https:") return false;
		const host = u.hostname.replace(/^\[|\]$/g, "");
		return !(host.includes(":") || IPV4_RE.test(host));
	} catch {
		return false;
	}
};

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

export const getMimeTypeExtension = (
	mimeType: string | null | undefined,
): string => {
	if (!mimeType) return "bin";
	const parts = mimeType.split("/");
	if (parts.length === 2 && parts[0] === "image") {
		const subType = parts[1].toLowerCase();
		if (subType === "jpeg") return "jpg";
		if (["png", "gif", "webp", "svg+xml", "heic", "heif"].includes(subType)) {
			return subType.replace("+xml", "");
		}
	}
	return "bin";
};
