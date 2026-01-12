import type { KVNamespace } from "@cloudflare/workers-types";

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
