/**
 * Shared URL utilities.
 * Heavy dependencies like 'normalize-url' are avoided here to keep the frontend bundle small.
 */

export const isValidUrl = (url: string): boolean => {
	try {
		const u = new URL(url);
		return u.protocol === "http:" || u.protocol === "https:";
	} catch {
		return false;
	}
};

/** Pasted-text entries have no page; their url is `text:<content hash>`. */
export const TEXT_SOURCE_PREFIX = "text:";

export const isTextSource = (url: string): boolean =>
	url.startsWith(TEXT_SOURCE_PREFIX);

export const getDomain = (url: string): string => {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
};

export const isInstagramUrl = (url: string): boolean =>
	getDomain(url) === "instagram.com";

/** Username of an Instagram profile URL; null for posts, reels and other pages. */
export const instagramProfile = (url: string): string | null => {
	if (!isInstagramUrl(url)) return null;
	const [name, ...rest] = new URL(url).pathname.split("/").filter(Boolean);
	const page = ["p", "reel", "reels", "stories", "explore", "accounts"];
	return /^[\w.]+$/.test(name ?? "") && !rest.length && !page.includes(name)
		? name.toLowerCase()
		: null;
};

/** An iCalendar feed link (`webcal:`, `.ics` or an `/ics/` path) as https, or null. */
export const icsFeedUrl = (url: string): string | null => {
	try {
		const u = new URL(url.replace(/^webcal:/i, "https:"));
		return /^https?:$/.test(u.protocol) && /\.ics$|\/ics\//i.test(u.pathname)
			? u.href
			: null;
	} catch {
		return null;
	}
};

export const isRaUrl = (url: string): boolean => getDomain(url) === "ra.co";

export const isEventbriteUrl = (url: string): boolean =>
	getDomain(url) === "eventbrite.com";

export const isLumaUrl = (url: string): boolean =>
	["lu.ma", "luma.com"].includes(getDomain(url));

/**
 * Links that may be pages to subscribe to, by kind; each kind's module in
 * src/services/sources decides which are and what URL to keep.
 */
export const SUBSCRIPTION_KINDS = {
	instagram: (url: string) => !!instagramProfile(url),
	ics: (url: string) => !!icsFeedUrl(url),
	luma: isLumaUrl,
};
export type SubscriptionKind = keyof typeof SUBSCRIPTION_KINDS;

export const subscriptionKind = (url: string) =>
	(Object.keys(SUBSCRIPTION_KINDS) as SubscriptionKind[]).find((kind) =>
		SUBSCRIPTION_KINDS[kind](url),
	);

export const isPeatixUrl = (url: string): boolean => {
	const domain = getDomain(url);
	return domain === "peatix.com" || domain.endsWith(".peatix.com");
};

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
 * Query params stripped by normalization. Single source of truth: the frontend
 * matches these by hand, the backend hands them to 'normalize-url'.
 */
export const TRACKING_PARAMS: (string | RegExp)[] = [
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
];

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
		for (const key of [...u.searchParams.keys()]) {
			if (
				TRACKING_PARAMS.some((p) =>
					typeof p === "string" ? p === key : p.test(key),
				)
			) {
				u.searchParams.delete(key);
			}
		}
		return u.toString();
	} catch {
		return url;
	}
};

export const compareUrls = (url1: string, url2: string): boolean =>
	normalizeEventUrl(url1) === normalizeEventUrl(url2);

export const isDirectImageUrl = (url: string): boolean => {
	try {
		return /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(new URL(url).pathname);
	} catch {
		return false;
	}
};

export function safeJsonParse<T>(value: string | null | undefined): T | null {
	if (value == null || value === "") return null;
	try {
		return JSON.parse(value) as T;
	} catch {
		return null;
	}
}
