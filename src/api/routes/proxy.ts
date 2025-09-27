import { decodeHTML } from "entities";
import { isValidUrl } from "../../../common/utils/url-utils";
import type { KVLinkService } from "../../services/links";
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

			const fetchHeaders = new Headers({
				"User-Agent":
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
			});
			try {
				const { origin } = new URL(targetUrl);
				if (origin.startsWith("http")) {
					fetchHeaders.set("Referer", `${origin}/`);
				}
			} catch (e) {
				console.warn(
					`Could not set Referer for URL (${targetUrl}): ${
						e instanceof Error ? e.message : String(e)
					}`,
				);
			}

			try {
				console.log(`Fetching: ${targetUrl}`);
				const response = await fetch(targetUrl, { headers: fetchHeaders });

				if (!response.ok) {
					console.error(
						`Failed fetch for ${targetUrl}: Status ${response.status}`,
					);
					return new Response(
						`Proxy failed to fetch resource: ${response.status}`,
						{
							status: response.status,
							headers: { ...corsHeaders, "Content-Type": "text/plain" },
						},
					);
				}

				const responseHeaders = new Headers(response.headers);
				Object.entries(corsHeaders).forEach(([key, value]) =>
					responseHeaders.set(key, value),
				);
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
				console.error(`Network error fetching ${targetUrl}:`, error);
				return jsonResponse(
					createErrorResponse("Proxy fetch network error", error),
				);
			}
		},
		false,
	);

	router.add(
		"GET",
		"/api/favicon",
		async (request) => {
			const url = new URL(request.url);
			const domain = url.searchParams.get("domain");
			if (!domain)
				return jsonResponse(createErrorResponse("Missing domain", null, 400));
			const decDomain = decodeURIComponent(domain);

			const cachedUrl = await globalLinks.getFavicon(decDomain);
			if (cachedUrl) {
				const m = cachedUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
				if (m) {
					const s = atob(m[2]);
					const b = new Uint8Array(s.length);
					for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
					return createResponse(b.buffer, 200, m[1], {
						"Cache-Control": "public,max-age=2592000",
					});
				}
			}

			let res = await fetch(
				`https://icons.duckduckgo.com/ip3/${decDomain}.ico`,
			).catch(() => null);
			if (!res || !res.ok)
				res = await fetch(
					`https://www.google.com/s2/favicons?sz=32&domain_url=${decDomain}`,
				).catch(() => null);

			if (!res || !res.ok) {
				const s = atob(
					"R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
				);
				const b = new Uint8Array(s.length);
				for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
				return createResponse(b.buffer, 200, "image/png", {
					"Cache-Control": "public,max-age=86400",
				});
			}

			const buffer = await res.arrayBuffer();
			const ct = res.headers.get("Content-Type") || "image/x-icon";
			const u8 = new Uint8Array(buffer);
			let bin = "";
			for (let i = 0; i < u8.length; i++) {
				bin += String.fromCharCode(u8[i]);
			}
			const dataUrl = `data:${ct};base64,${btoa(bin)}`;
			await globalLinks.setFavicon(decDomain, dataUrl);
			return createResponse(buffer, 200, ct, {
				"Cache-Control": "public,max-age=2592000",
			});
		},
		false,
	);
};
