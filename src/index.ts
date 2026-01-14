import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { createApiRouter } from "./api/index";
import { type ServerUser, verifySessionValue } from "./utils/auth-utils";

/**
 * Hono app instance with Bindings type safety.
 */
const app = new Hono<{ Bindings: Env; Variables: { user?: ServerUser } }>();

// Enable CORS for all API routes
app.use("/api/*", cors());

/**
 * Authentication Middleware
 * Only applies to /api/* to avoid unnecessary DB hits on static assets and images.
 */
app.use("/api/*", async (c, next) => {
	const sessionValue = getCookie(c, "happenings_session");

	if (!sessionValue) {
		c.set("user", undefined);
		return await next();
	}

	const verifiedUser = await verifySessionValue(sessionValue, c.env.DB as any);
	c.set("user", verifiedUser || undefined);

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
	} catch (_e: any) {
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
	return await c.env.ASSETS.fetch(c.req.raw);
});

export default app;
