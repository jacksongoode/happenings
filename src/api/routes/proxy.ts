import { decodeHTML } from "entities";
import type { Hono } from "hono";
import { isValidUrl } from "../../../common/utils/url-utils";
import { getRandomUserAgent, networkRequest } from "../../utils/network-utils";
import { createErrorResponse } from "../helpers";
import type { HonoEnv } from "../index";

const handleProxyError = (c: any, error: unknown, targetUrl: string) => {
	console.error(`Network error fetching ${targetUrl}:`, error);
	let status = 500;
	if (error instanceof Error && error.message.includes("status:")) {
		const match = error.message.match(/status: (\d+)/);
		if (match) status = parseInt(match[1], 10);
	}
	return c.json(
		createErrorResponse("Proxy fetch network error", error, status),
		status,
	);
};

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

export const registerProxyRoutes = (api: Hono<HonoEnv>) => {
	api.get("/proxy", async (c) => {
		const targetUrlParam = c.req.query("url");
		if (!targetUrlParam)
			return c.json(
				createErrorResponse("Missing URL parameter", null, 400),
				400,
			);

		const targetUrl = decodeHTML(targetUrlParam);
		if (!isValidUrl(targetUrl))
			return c.json(createErrorResponse("Invalid URL format", null, 400), 400);

		try {
			const response = await networkRequest(targetUrl);
			const headers = new Headers(response.headers);
			headers.set("Access-Control-Allow-Origin", "*");
			headers.set("Cache-Control", "public, max-age=604800");
			if (!headers.has("Content-Type"))
				headers.set("Content-Type", "application/octet-stream");

			return new Response(response.body, { status: response.status, headers });
		} catch (error) {
			return handleProxyError(c, error, targetUrl);
		}
	});

	api.get("/favicon", async (c) => {
		const { faviconService } = c.get("services");
		const domain = c.req.query("domain");
		if (!domain)
			return c.json(createErrorResponse("Missing domain", null, 400), 400);

		const decDomain = decodeURIComponent(domain);
		const cachedUrl = await faviconService.getFavicon(decDomain);

		if (cachedUrl) {
			const match = cachedUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
			if (match) {
				const buffer = Uint8Array.from(atob(match[2]), (m) => m.charCodeAt(0));
				return new Response(buffer, {
					headers: {
						"Content-Type": match[1],
						"Cache-Control": "public, max-age=2592000",
					},
				});
			}
		}

		const upstreamResponse = await fetchAndProcessFavicon(decDomain);
		if (!upstreamResponse) {
			const fallbackPixel = Uint8Array.from(
				atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
				(m) => m.charCodeAt(0),
			);
			return new Response(fallbackPixel, {
				headers: {
					"Content-Type": "image/gif",
					"Cache-Control": "public, max-age=86400",
				},
			});
		}

		const buffer = await upstreamResponse.arrayBuffer();
		const contentType =
			upstreamResponse.headers.get("Content-Type") || "image/x-icon";
		const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
		await faviconService.setFavicon(
			decDomain,
			`data:${contentType};base64,${base64}`,
		);

		return new Response(buffer, {
			headers: {
				"Content-Type": contentType,
				"Cache-Control": "public, max-age=2592000",
			},
		});
	});
};
