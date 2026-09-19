import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { createApiRouter } from "./api/index";
import {
	SESSION_MAX_AGE,
	type ServerUser,
	shouldRefreshSession,
	verifySessionValue,
	refreshSession,
	isSecure,
} from "./utils/auth";

const app = new Hono<{ Bindings: Env; Variables: { user?: ServerUser } }>();

app.use("/api/*", cors());

app.use("/api/*", async (c, next) => {
	const sessionId = getCookie(c, "happenings_session");

	if (!sessionId) {
		c.set("user", undefined);
		return await next();
	}

	const result = await verifySessionValue(sessionId, c.env.DB as any);
	if (result) {
		c.set("user", result);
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
app.all("*", async (c) => {
	if (!c.env.ASSETS) {
		return c.text("Static assets not configured.", 500);
	}
	const res = await c.env.ASSETS.fetch(c.req.raw);
	const newRes = new Response(res.body, res);
	const { pathname } = new URL(c.req.url);
	const noCache = [
		"/",
		"/index.html",
		"/app.js",
		"/manifest.json",
		"/styles.css",
	];
	newRes.headers.set(
		"Cache-Control",
		noCache.includes(pathname)
			? "no-cache"
			: /-[a-z0-9]{6,}\.js$/.test(pathname) // hashed chunks (chunk-abc123.js), not app.js
				? "public, max-age=31536000, immutable"
				: "public, max-age=3600",
	);
	return newRes;
});

export default app;
