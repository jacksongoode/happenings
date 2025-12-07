import { decodeHTML } from "entities";
import { RetriableError, retry } from "../../../common/utils/retry-utils";
import { isValidUrl } from "../../../common/utils/url-utils";
import type { KVLinkService } from "../../services/links";
import { getRandomUserAgent } from "../../utils/user-agents";
import {
	corsHeaders,
	createErrorResponse,
	createResponse,
	jsonResponse,
} from "../helpers";
import type { Router } from "../router";

interface ProxyRouteDeps {
	router: Router;
	globalLinks: KVLinkService;
}

const determineReferer = (targetUrl: string): string | null => {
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
	} catch (e) {
		console.warn(
			`Could not determine Referer for URL (${targetUrl}): ${
				e instanceof Error ? e.message : String(e)
			}`,
		);
	}
	return null;
};

const handleProxyError = (error: unknown, targetUrl: string): Response => {
	console.error(`Network error fetching ${targetUrl}:`, error);
	let status = 500;
	if (error instanceof Error) {
		const match = error.message.match(/Fetch failed with status (\d+)/);
		if (match?.[1]) {
			status = parseInt(match[1], 10);
		}
	}
	return jsonResponse(
		createErrorResponse("Proxy fetch network error", error, status),
		{ status },
	);
};

const handleFaviconCache = async (
	links: KVLinkService,
	domain: string,
): Promise<Response | null> => {
	const cachedUrl = await links.getFavicon(domain);
	if (!cachedUrl) return null;

	const match = cachedUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
	if (!match) return null;

	const [, contentType, base64] = match;
	const buffer = Buffer.from(base64, "base64");

	return createResponse(buffer.buffer, 200, contentType, {
		"Cache-Control": "public, max-age=2592000",
		Expires: new Date(Date.now() + 2592000000).toUTCString(),
	});
};

const fetchAndProcessFavicon = async (
	domain: string,
): Promise<Response | null> => {
	const fetchOptions = { headers: { "User-Agent": getRandomUserAgent() } };
	const urls = [
		`https://icons.duckduckgo.com/ip3/${domain}.ico`,
		`https://www.google.com/s2/favicons?sz=32&domain_url=${domain}`,
	];

	for (const url of urls) {
		try {
			const res = await fetch(url, fetchOptions);
			if (res.ok) return res;
		} catch (e) {
			console.warn(`Favicon fetch failed for ${url}:`, e);
		}
	}

	return null;
};

const createFallbackFaviconResponse = (): Response => {
	const fallbackPixel = Buffer.from(
		"R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
		"base64",
	);
	return createResponse(fallbackPixel.buffer, 200, "image/gif", {
		"Cache-Control": "public, max-age=86400",
		Expires: new Date(Date.now() + 86400000).toUTCString(),
	});
};

export const registerProxyRoutes = ({
	router,
	globalLinks,
}: ProxyRouteDeps) => {
	router.add(
		"GET",
		"/api/proxy",
		async (request) => {
			const requestUrl = new URL(request.url);
			const targetUrlParam = requestUrl.searchParams.get("url");

			if (!targetUrlParam) {
				return jsonResponse(
					createErrorResponse("Missing URL parameter", null, 400),
				);
			}
			const targetUrl = decodeHTML(targetUrlParam);
			if (!isValidUrl(targetUrl)) {
				return jsonResponse(
					createErrorResponse("Invalid URL format", null, 400),
				);
			}

			const fetchHeaders = new Headers({ "User-Agent": getRandomUserAgent() });
			const referer = determineReferer(targetUrl);
			if (referer) {
				fetchHeaders.set("Referer", referer);
			}

			try {
				const response = await retry(async () => {
					const res = await fetch(targetUrl, { headers: fetchHeaders });
					if (!res.ok) {
						throw new RetriableError(`Fetch failed with status ${res.status}`);
					}
					return res;
				});

				const responseHeaders = new Headers(response.headers);
				Object.entries(corsHeaders).forEach(([key, value]) => {
					responseHeaders.set(key, value);
				});
				responseHeaders.set("Cache-Control", "public, max-age=604800");
				if (!responseHeaders.has("Content-Type")) {
					responseHeaders.set("Content-Type", "application/octet-stream");
				}

				return new Response(response.body, {
					status: response.status,
					statusText: response.statusText,
					headers: responseHeaders,
				});
			} catch (error) {
				return handleProxyError(error, targetUrl);
			}
		},
		false,
	);

	router.add(
		"GET",
		"/api/favicon",
		async (request) => {
			try {
				const url = new URL(request.url);
				const domain = url.searchParams.get("domain");
				if (!domain) {
					return jsonResponse(createErrorResponse("Missing domain", null, 400));
				}
				const decDomain = decodeURIComponent(domain);

				// 1. Try to serve from cache first
				const cachedResponse = await handleFaviconCache(globalLinks, decDomain);
				if (cachedResponse) return cachedResponse;

				// 2. If not cached, fetch from upstream providers
				const upstreamResponse = await fetchAndProcessFavicon(decDomain);
				if (!upstreamResponse) {
					return createFallbackFaviconResponse();
				}

				// 3. Process the successful response, cache it, and return it
				const buffer = await upstreamResponse.arrayBuffer();
				const contentType =
					upstreamResponse.headers.get("Content-Type") || "image/x-icon";
				const dataUrl = `data:${contentType};base64,${Buffer.from(buffer).toString("base64")}`;
				await globalLinks.setFavicon(decDomain, dataUrl);

				return createResponse(buffer, 200, contentType, {
					"Cache-Control": "public, max-age=2592000",
					Expires: new Date(Date.now() + 2592000000).toUTCString(),
				});
			} catch (error) {
				console.error("Favicon main handler error:", error);
				return jsonResponse(
					createErrorResponse("Failed to process favicon request", error),
				);
			}
		},
		false,
	);
};
