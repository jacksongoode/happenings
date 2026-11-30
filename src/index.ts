import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { createApiRouter, type HonoEnv } from "./api/index";
import { D1LinkService } from "./services/links";
import { runSubscriptions } from "./services/subscriptions";
import {
	SESSION_MAX_AGE,
	type ServerUser,
	shouldRefreshSession,
	verifySessionValue,
	refreshSession,
	isSecure,
} from "./utils/auth";

const app = new Hono<HonoEnv>();

app.use("/api/*", cors());

app.use("/api/*", async (c, next) => {
	const sessionId = getCookie(c, "happenings_session");

	if (!sessionId) {
		c.set("user", undefined);
		return await next();
	}

	// Query the list alongside the session check: one D1 round trip, not two
	const entries =
		c.req.method === "GET" && c.req.path === "/api/happenings"
			? D1LinkService.create(c.env, {} as ServerUser).getLinks(sessionId)
			: undefined;
	entries?.catch(() => {});

	const result = await verifySessionValue(sessionId, c.env.DB as any);
	if (result) {
		c.set("user", result);
		c.set("entries", entries);
		// Sliding expiry: only write when the session is near its expiry window,
		// avoiding a D1 UPDATE on every single request.
		if (shouldRefreshSession(result.expiresAt)) {
			await refreshSession(c.env.DB as any, result.sessionId);
			setCookie(c, "happenings_session", result.sessionId, {
				path: "/",
				httpOnly: true,
				sameSite: "Lax",
				secure: isSecure(c.req.url),
				maxAge: SESSION_MAX_AGE,
			});
		}
	} else {
		c.set("user", undefined);
	}

	await next();
});

// Image serving from R2 (public, no auth needed)
app.get("/images/*", async (c) => {
	const key = c.req.path.substring("/images/".length);

	try {
		const object = await c.env.IMAGE_BUCKET.get(key);

		if (object === null) {
			return c.text("Image not found", 404);
		}

		const headers = new Headers();
		object.writeHttpMetadata(headers);
		headers.set("etag", object.httpEtag);
		headers.set("Cache-Control", "public, max-age=31536000, immutable");

		return new Response(object.body, { headers });
	} catch {
		return c.text("Error retrieving image", 500);
	}
});

/**
 * API Routing
 * Delegate /api/* requests to our refactored API handler.
 */
app.route("/api", createApiRouter());

/**
 * Static Assets Fallback
 * For any route not matched by Hono, serve from Cloudflare Assets.
 */
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default Object.assign(app, {
	scheduled: (_event, env, ctx) => ctx.waitUntil(runSubscriptions(env, ctx)),
} satisfies ExportedHandler<Env>);
