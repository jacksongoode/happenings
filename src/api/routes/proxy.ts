import { decodeHTML } from "entities";
import type { Hono } from "hono";
import { isSafeUrl } from "../../../common/utils/url-utils";
import { getRandomUserAgent, networkRequest } from "../../utils/network-utils";
import { createErrorResponse, handleApiError } from "../helpers";
import type { HonoEnv } from "../index";

const fetchAndProcessFavicon = async (domain: string) => {
	const fetchOptions = { headers: { "User-Agent": getRandomUserAgent() } };
	const urls = [
		`https://icons.duckduckgo.com/ip3/${domain}.ico`,
		`https://www.google.com/s2/favicons?domain=${domain}&sz=64`,
	];

	for (const url of urls) {
		try {
			const res = await networkRequest(url, fetchOptions);
			if (res.ok) return res;
		} catch (e) {
			console.warn(`Favicon fetch failed for ${url}:`, e);
		}
	}
	return null;
};

const FALLBACK_PIXEL = Uint8Array.from(
	atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
	(m) => m.charCodeAt(0),
);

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

		const cached = await cache.match(cacheKey);
		if (cached) return cached;

		const res = await fetchAndProcessFavicon(decodeURIComponent(domain));
		const notFound = !res;

		const response = new Response(
			notFound ? FALLBACK_PIXEL : await res.arrayBuffer(),
			{
				headers: {
					"Content-Type": notFound
						? "image/gif"
						: res.headers.get("Content-Type") || "image/x-icon",
					"Cache-Control": `public, max-age=${notFound ? 86400 : 2592000}, immutable`,
				},
			},
		);

		c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
		return response;
	});
};
