import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { AUTH_CONSTANTS } from "../common/constants";
import { createApiRouter } from "./api/index";
import { type ServerUser, verifySessionValue } from "./utils/auth-utils";

/**
 * Hono app instance with Bindings type safety.
 */
const app = new Hono<{ Bindings: Env; Variables: { user: ServerUser } }>();

// Enable CORS for all API routes
app.use("/api/*", cors());

/**
 * Authentication Middleware
 * Extracts and verifies the session cookie, attaching the user to the context.
 */
app.use("*", async (c, next) => {
	const sessionValue = getCookie(c, "happenings_session");

	if (!sessionValue) {
		c.set("user", null as any);
		return await next();
	}

	const verifiedUser = await verifySessionValue(sessionValue, c.env.DB as any);
	c.set("user", verifiedUser || (null as any));

	await next();
});

// Image serving from R2
app.get("/images/:key{.+$}", async (c) => {
	const key = c.req.param("key");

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
	} catch (e: any) {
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
