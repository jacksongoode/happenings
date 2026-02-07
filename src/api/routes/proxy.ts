import { decodeHTML } from "entities";
import type { Hono } from "hono";
import { isSafeUrl } from "../../../common/utils/url-utils";
import { getFaviconKvKey } from "../../utils/favicon-utils";
import { networkRequest } from "../../utils/network-utils";
import { createErrorResponse, handleApiError } from "../helpers";
import type { HonoEnv } from "../index";

export const registerProxyRoutes = (api: Hono<HonoEnv>) => {
	api.get("/proxy", async (c) => {
		const targetUrlParam = c.req.query("url");
		if (!targetUrlParam)
			return c.json(
				createErrorResponse("Missing URL parameter", null, 400),
				400,
			);

		const targetUrl = decodeHTML(targetUrlParam);
		if (!isSafeUrl(targetUrl))
			return c.json(
				createErrorResponse("Invalid or unsafe URL", null, 400),
				400,
			);

		try {
			const response = await networkRequest(targetUrl);
			const headers = new Headers(response.headers);
			headers.set("Access-Control-Allow-Origin", "*");
			headers.set("Cache-Control", "public, max-age=604800");
			if (!headers.has("Content-Type"))
				headers.set("Content-Type", "application/octet-stream");

			return new Response(response.body, { status: response.status, headers });
		} catch (error) {
			return handleApiError(c, error, "Proxy fetch network error");
		}
	});

	api.get("/favicon", async (c) => {
		const domain = c.req.query("domain");
		if (!domain)
			return c.json(createErrorResponse("Missing domain", null, 400), 400);

		const cache = caches.default;
		const cacheKey = new Request(c.req.url);
		const cachedResponse = await cache.match(cacheKey);
		if (cachedResponse) return cachedResponse;

		// 1. Resolve possible source URLs in order of preference
		const discoveredUrl = await c.env.HAPPENINGS.get(getFaviconKvKey(domain));

		const sources = [];
		if (discoveredUrl) sources.push(discoveredUrl);
		sources.push(`https://www.google.com/s2/favicons?domain=${domain}&sz=128`);
		sources.push(`https://icons.duckduckgo.com/ip3/${domain}.ico`);

		let finalResponse: Response | null = null;

		for (const source of sources) {
			try {
				const response = await networkRequest(source);
				const contentType = response.headers.get("Content-Type") || "";

				// If it's successful and NOT HTML, we've found our icon
				// (Some sites redirect /favicon.ico to their homepage, which is HTML)
				if (response.ok && !contentType.includes("text/html")) {
					const headers = new Headers(response.headers);
					headers.set("Access-Control-Allow-Origin", "*");
					headers.set(
						"Cache-Control",
						"public, max-age=2592000, stale-while-revalidate=86400, immutable",
					);
					if (!headers.has("Content-Type")) {
						headers.set("Content-Type", "image/x-icon");
					}

					finalResponse = new Response(response.body, {
						status: 200,
						headers,
					});
					break;
				}
			} catch (error) {
				console.warn(`Failed to fetch favicon from ${source}:`, error);
			}
		}

		if (finalResponse) {
			// Store successful response in Edge Cache
			c.executionCtx.waitUntil(cache.put(cacheKey, finalResponse.clone()));
			return finalResponse;
		}

		// 2. All sources failed - Cache 404 for 1 day
		const errorRes = new Response("Favicon not found", { status: 404 });
		errorRes.headers.set("Cache-Control", "public, max-age=86400");
		c.executionCtx.waitUntil(cache.put(cacheKey, errorRes.clone()));
		return errorRes;
	});
};
