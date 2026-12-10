import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import { networkRequest } from "./network";
import { getMimeTypeExtension } from "./url-server";

export async function generateImageHash(buffer: ArrayBuffer): Promise<string> {
	const hashBuffer = await crypto.subtle.digest("MD5", buffer);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	const fullHashHex = hashArray
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
	return fullHashHex.substring(0, 16);
}

/** Hash + store an image in R2 under uploads/, returning its object key. */
export async function storeImage(
	bucket: R2Bucket,
	buffer: ArrayBuffer,
	contentType: string | null | undefined,
): Promise<string> {
	const filename = `${await generateImageHash(buffer)}.${getMimeTypeExtension(contentType)}`;
	const key = `uploads/${filename}`;
	await bucket.put(key, buffer, {
		httpMetadata: { contentType: contentType || "application/octet-stream" },
		customMetadata: { filename },
	});
	return key;
}

/** Copies a domain's icon into R2 at favicons/<domain>. */
export const storeFavicon = async (bucket: R2Bucket, key: string) => {
	const domain = key.slice("favicons/".length);
	if (!/^[a-z0-9.-]+$/.test(domain)) return null;

	for (const source of [
		`https://www.google.com/s2/favicons?domain=${domain}&sz=128`,
		`https://icons.duckduckgo.com/ip3/${domain}.ico`,
	]) {
		const res = await networkRequest(source).catch(() => null);
		if (!res?.ok) continue;
		const contentType = res.headers.get("Content-Type") || "image/x-icon";
		await bucket.put(key, await res.arrayBuffer(), {
			httpMetadata: { contentType },
		});
		return bucket.get(key);
	}
	return null;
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
