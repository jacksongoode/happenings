import { Hono } from "hono";
import { cache } from "hono/cache";
import { getCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { matchedRoutes } from "hono/route";
import { createApiRouter, type HonoEnv } from "./api/index";
import { D1LinkService } from "./services/links";
import { pruneEvents, track, withMetrics } from "./services/metrics";
import { sendMorningSummaries } from "./services/push";
import { pollQueued, runSubscriptions } from "./services/subscriptions";
import {
	SESSION_MAX_AGE,
	type ServerUser,
	shouldRefreshSession,
	verifySessionValue,
	refreshSession,
	isSecure,
} from "./utils/auth";
import { storeFavicon } from "./utils/helpers";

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

// Every write and calendar read is recorded with its route, status and time.
app.use("/api/*", (c, next) =>
	withMetrics(
		{
			db: c.env.DB,
			defer: (p) => c.executionCtx.waitUntil(p),
			userId: c.get("user")?.id,
		},
		async () => {
			const start = Date.now();
			await next();
			// The matched endpoint, even when middleware answered (401, 429, 500).
			const route =
				matchedRoutes(c).findLast((r) => r.method !== "ALL")?.path ??
				c.req.path;
			if (c.req.method === "GET" && !route.includes("/calendar/")) return;
			const body = c.res.ok
				? null
				: await c.res
						.clone()
						.json<any>()
						.catch(() => null);
			track(`${c.req.method} ${route}`, {
				ok: c.res.ok,
				ms: Date.now() - start,
				detail: {
					status: c.res.status,
					error: c.error?.message ?? body?.error?.message,
					cause: body?.error?.details,
				},
			});
		},
	),
);

// Image serving from R2 behind the edge cache (public, no auth needed); favicons are fetched on first miss
app.get(
	"/images/*",
	cache({ cacheName: "images", cacheableStatusCodes: [200, 404] }),
);
app.get("/images/*", async (c) => {
	const key = c.req.path.substring("/images/".length);

	try {
		const object =
			(await c.env.IMAGE_BUCKET.get(key)) ??
			(key.startsWith("favicons/")
				? await storeFavicon(c.env.IMAGE_BUCKET, key)
				: null);

		if (object === null) {
			return c.text("Image not found", 404, {
				"Cache-Control": "public, max-age=3600",
			});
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
	const res = await c.env.ASSETS.fetch(c.req.raw);
	if (res.status !== 404) return res;
	// A miss (a chunk from a build this edge doesn't have yet, mid-deploy) must not stick.
	const miss = new Response(res.body, res);
	miss.headers.set("Cache-Control", "no-store");
	return miss;
});

export default Object.assign(app, {
	scheduled: (event, env, ctx) =>
		withMetrics({ db: env.DB, defer: (p) => ctx.waitUntil(p) }, () =>
			ctx.waitUntil(
				event.cron === "0 * * * *"
					? sendMorningSummaries(env, event.scheduledTime)
					: Promise.all([runSubscriptions(env), pruneEvents(env.DB)]),
			),
		),
	queue: (batch, env, ctx) =>
		withMetrics({ db: env.DB, defer: (p) => ctx.waitUntil(p) }, () =>
			pollQueued(batch, env, ctx),
		),
} satisfies ExportedHandler<Env, string>);
