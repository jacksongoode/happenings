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

		const { faviconService } = c.get("services");
		const decodedDomain = decodeURIComponent(domain);

		// 1. Check KV for cached high-quality URL
		const cachedUrl = await faviconService.getFaviconUrl(decodedDomain);
		if (cachedUrl) {
			c.header("Cache-Control", "public, max-age=86400"); // Cache the redirect for 1 day
			return c.redirect(cachedUrl, 302);
		}

		// 2. Fallback to Google's favicon service (Redirecting is cheaper than proxying)
		const googleFallback = `https://www.google.com/s2/favicons?domain=${decodedDomain}&sz=128`;
		c.header("Cache-Control", "public, max-age=3600"); // Cache fallback redirect for 1 hour
		return c.redirect(googleFallback, 302);
	});
};
