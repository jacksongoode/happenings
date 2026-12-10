import { decodeHTML } from "entities";
import type { Hono } from "hono";
import { isValidUrl } from "../../../common/utils/url";
import { networkRequest } from "../../utils/network";
import { handleApiError, respondError } from "../helpers";
import type { HonoEnv } from "../index";

export const registerProxyRoutes = (api: Hono<HonoEnv>) => {
	api.get("/proxy", async (c) => {
		const targetUrlParam = c.req.query("url");
		if (!targetUrlParam) return respondError(c, "Missing URL parameter", 400);

		const targetUrl = decodeHTML(targetUrlParam);
		if (!isValidUrl(targetUrl)) return respondError(c, "Invalid URL", 400);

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
};
