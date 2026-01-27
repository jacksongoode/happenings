import { NETWORK_CONSTANTS } from "../../common/constants";
import { RetriableError, retry } from "../../common/utils/retry-utils";
import { determineReferer } from "../../common/utils/url-utils";
import { USER_AGENTS } from "./user-agents";

/**
 * Gets a random user agent string from the generated list.
 * @returns {string} A random user agent string.
 */
export const getRandomUserAgent = (): string => {
	const randomIndex = Math.floor(Math.random() * USER_AGENTS.length);
	return USER_AGENTS[randomIndex];
};

export interface FetchOptions extends RequestInit {
	retryCount?: number;
	retryDelayMs?: number;
}

/**
 * A standardized fetch wrapper that includes automatic retry logic, randomized User-Agents,
 * and intelligent Referer determination.
 * @param {string} url - The URL to fetch.
 * @param {FetchOptions} options - Fetch and retry configuration options.
 * @returns {Promise<Response>} A promise resolving to the fetch Response.
 */
export async function networkRequest(
	url: string,
	options: FetchOptions = {},
): Promise<Response> {
	const { retryCount = 3, retryDelayMs = 1000, ...fetchOptions } = options;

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

	return retry(
		async () => {
			const controller = new AbortController();
			const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

			try {
				const res = await fetch(url, {
					...fetchOptions,
					headers,
					signal: controller.signal,
				});

				if (!res.ok && res.status >= 500) {
					throw new RetriableError(`Server error: ${res.status}`);
				}

				if (res.status === 429) {
					throw new RetriableError("Rate limited (429)");
				}

				// If it's a successful response and has a body, we might want to cap it
				// but only for HTML/text requests to avoid OOM on large pages.
				const contentType = res.headers.get("Content-Type") || "";
				if (
					res.ok &&
					res.body &&
					(contentType.includes("text/html") ||
						contentType.includes("text/plain"))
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
		},
		retryCount,
		retryDelayMs,
	);
}
