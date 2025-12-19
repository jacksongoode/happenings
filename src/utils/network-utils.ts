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
			const res = await fetch(url, {
				...fetchOptions,
				headers,
			});

			if (!res.ok && res.status >= 500) {
				throw new RetriableError(`Server error: ${res.status}`);
			}

			if (res.status === 429) {
				throw new RetriableError("Rate limited (429)");
			}

			return res;
		},
		retryCount,
		retryDelayMs,
	);
}
