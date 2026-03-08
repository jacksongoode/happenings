import type { KVNamespace } from "@cloudflare/workers-types";
import { getDomain } from "../../common/utils/url";

/**
 * Generates a short MD5 hash for a given buffer.
 * Primarily used for generating consistent filenames for images in R2.
 * @param buffer The data buffer to hash.
 * @returns A promise resolving to a 16-character hex string.
 */
export async function generateImageHash(buffer: ArrayBuffer): Promise<string> {
	const hashBuffer = await crypto.subtle.digest("MD5", buffer);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	const fullHashHex = hashArray
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
	return fullHashHex.substring(0, 16);
}

/**
 * Utility for managing favicon discovery and KV key generation.
 */

export const getFaviconKvKey = (domain: string): string =>
	`favicon_url:${domain.toLowerCase()}`;

/**
 * High-level utility to discover a favicon from content and store it in KV.
 */
export const tryDiscoverAndStoreFavicon = async (
	kv: KVNamespace,
	url: string,
	content: string | Record<string, any>,
): Promise<void> => {
	try {
		const domain = getDomain(url);
		if (!domain) return;

		const html =
			typeof content === "string" ? content : (content as any)?.raw_html;
		if (!html) return;

		const match = html.match(
			/<link[^>]*rel=["'](?:apple-touch-icon|(?:shortcut )?icon)["'][^>]*href=["']([^"']+)["']/i,
		);
		if (match?.[1]) {
			const faviconUrl = new URL(match[1], url).href;
			await kv.put(getFaviconKvKey(domain), faviconUrl, {
				expirationTtl: 2592000,
			});
		}
	} catch (e) {
		console.warn("Favicon discovery failed:", e);
	}
};

export interface RateLimitResult {
	success: boolean;
	remaining: number;
	reset: number;
}

/**
 * Simple KV-based rate limiter (Fixed window)
 * Deduplicated and minimal implementation.
 */
export const checkRateLimit = async (
	kv: KVNamespace,
	key: string,
	limit: number,
	windowSeconds: number,
): Promise<RateLimitResult> => {
	const now = Math.floor(Date.now() / 1000);
	const windowId = Math.floor(now / windowSeconds);
	const windowKey = `ratelimit:${key}:${windowId}`;
	const reset = (windowId + 1) * windowSeconds;

	const count = parseInt((await kv.get(windowKey)) || "0", 10);

	if (count >= limit) {
		return { success: false, remaining: 0, reset };
	}

	const newCount = count + 1;
	await kv.put(windowKey, newCount.toString(), {
		expirationTtl: windowSeconds * 2,
	});

	return { success: true, remaining: limit - newCount, reset };
};
