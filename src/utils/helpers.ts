import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import { getDomain } from "../../common/utils/url";
import { getMimeTypeExtension } from "./url-server";

export async function generateImageHash(buffer: ArrayBuffer): Promise<string> {
	const hashBuffer = await crypto.subtle.digest("MD5", buffer);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	const fullHashHex = hashArray
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
	return fullHashHex.substring(0, 16);
}

/** Hash + store an image in R2 under uploads/, returning its key and filename. */
export async function storeImage(
	bucket: R2Bucket,
	buffer: ArrayBuffer,
	contentType: string | null | undefined,
): Promise<{ key: string; filename: string }> {
	const filename = `${await generateImageHash(buffer)}.${getMimeTypeExtension(contentType)}`;
	const key = `uploads/${filename}`;
	await bucket.put(key, buffer, {
		httpMetadata: { contentType: contentType || "application/octet-stream" },
		customMetadata: { filename },
	});
	return { key, filename };
}

export const getFaviconKvKey = (domain: string): string =>
	`favicon_url:${domain.toLowerCase()}`;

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
