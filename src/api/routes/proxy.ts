import { decodeHTML } from "entities";
import type { Hono } from "hono";
import { isSafeUrl } from "../../../common/utils/url-utils";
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

		// 1. Check Cloudflare Edge Cache first (Ultra-fast, colo-local)
		const cache = caches.default;
		const cacheKey = new Request(c.req.url);
		const cachedResponse = await cache.match(cacheKey);
		if (cachedResponse) return cachedResponse;

		const { faviconService } = c.get("services");
		const decodedDomain = decodeURIComponent(domain).toLowerCase();

		// 2. Resolve target URL (KV Discovery -> Fallback)
		const discoveredUrl = await faviconService.getFaviconUrl(decodedDomain);
		const targetUrl =
			discoveredUrl ||
			`https://www.google.com/s2/favicons?domain=${decodedDomain}&sz=128`;

		const ttl = discoveredUrl ? 86400 : 3600; // 1 day for hits, 1 hour for fallbacks

		// 3. Create 302 Redirect with Cache-Control
		const response = c.redirect(targetUrl, 302);
		response.headers.set(
			"Cache-Control",
			`public, max-age=${ttl}, stale-while-revalidate=3600`,
		);

		// Store in Edge Cache for next time
		c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));

		return response;
	});
};
