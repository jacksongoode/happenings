import { NETWORK_CONSTANTS } from "../../common/constants";
import { track } from "../services/metrics";
import { determineReferer } from "./url-server";
import { getRandomUserAgent } from "./user-agents";

/** Page HTML via ScrapingAnt (1 credit, no JS), for sites that block Workers egress. */
export const relayFetch = async (
	url: string,
	apiKey?: string,
	headers: Record<string, string> = {},
) => {
	if (!apiKey) return "";
	// ScrapingAnt forwards `ant-` prefixed headers to the target.
	const forwarded = Object.entries(headers).map(([k, v]) => [`ant-${k}`, v]);
	const start = Date.now();
	const res = await fetch(
		`https://api.scrapingant.com/v2/general?browser=false&url=${encodeURIComponent(url)}`,
		{
			headers: { "x-api-key": apiKey, ...Object.fromEntries(forwarded) },
			signal: AbortSignal.timeout(20000),
		},
	).catch(() => null);
	track("relay", {
		ok: !!res?.ok,
		ms: Date.now() - start,
		detail: { url, status: res?.status },
	});
	return res?.ok ? res.text() : "";
};

export async function networkRequest(
	url: string,
	fetchOptions: RequestInit = {},
): Promise<Response> {
	const headers = new Headers(fetchOptions.headers);

	if (!headers.has("User-Agent")) {
		headers.set("User-Agent", getRandomUserAgent());
	}

	if (!headers.has("Referer")) {
		const referer = determineReferer(url);
		if (referer) headers.set("Referer", referer);
	}

	if (!headers.has("Accept-Language")) {
		headers.set("Accept-Language", "en-US,en;q=0.9,ja-JP;q=0.8,ja;q=0.7");
	}

	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

	try {
		const res = await fetch(url, {
			...fetchOptions,
			headers,
			signal: controller.signal,
		});

		// If it's a successful response and has a body, we might want to cap it
		// but only for HTML/text requests to avoid OOM on large pages.
		const contentType = res.headers.get("Content-Type") || "";
		if (
			res.ok &&
			res.body &&
			(contentType.includes("text/html") || contentType.includes("text/plain"))
		) {
			const reader = res.body.getReader();
			const MAX_BYTES = NETWORK_CONSTANTS.MAX_FETCH_SIZE_BYTES;
			let totalBytes = 0;
			const chunks: Uint8Array[] = [];

			while (totalBytes < MAX_BYTES) {
				const { done, value } = await reader.read();
				if (done) break;
				chunks.push(value);
				totalBytes += value.length;
			}

			if (totalBytes >= MAX_BYTES) {
				await reader.cancel();
			}

			// Reconstruct the response with the capped body
			const combined = new Uint8Array(totalBytes);
			let offset = 0;
			for (const chunk of chunks) {
				combined.set(chunk, offset);
				offset += chunk.length;
			}

			return new Response(combined, {
				status: res.status,
				statusText: res.statusText,
				headers: res.headers,
			});
		}

		return res;
	} finally {
		clearTimeout(timeoutId);
	}
}
