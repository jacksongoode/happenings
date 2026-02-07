import type { KVNamespace } from "@cloudflare/workers-types";
import { getDomain } from "../../common/utils/url-utils";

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
