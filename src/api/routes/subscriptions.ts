import type { Hono } from "hono";
import { D1LinkService } from "../../services/links";
import { errorMessage, track } from "../../services/metrics";
import { getSource } from "../../services/sources";
import {
	runSubscription,
	type Subscription,
} from "../../services/subscriptions";
import {
	createSuccessResponse,
	handleApiError,
	NO_CACHE_HEADERS,
	respondError,
} from "../helpers";
import type { AuthenticatedEnv } from "../index";

const MAX_SUBSCRIPTIONS = 50;
const UPCOMING = "json_extract(value, '$.details.startDate') >= date('now')";

export const registerSubscriptionRoutes = (api: Hono<AuthenticatedEnv>) => {
	api.get("/subscriptions", async (c) => {
		try {
			const { results } = await c.env.DB.prepare(
				`SELECT id, url, label, last_run_at, last_error, (SELECT count(*) FROM json_each(events_json) WHERE ${UPCOMING}) AS event_count FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC`,
			)
				.bind(c.get("user").id)
				.all();
			return c.json(createSuccessResponse(results), 200, NO_CACHE_HEADERS);
		} catch (error) {
			return handleApiError(c, error, "Failed to fetch subscriptions");
		}
	});

	/** Subscribes and reads the page in the background; the first check sets last_run_at. */
	api.post("/subscribe", async (c) => {
		const body = await c.req.json();
		const url = await getSource(body.url ?? "")?.resolve(body.url, c.env);
		if (!url) return respondError(c, "This link can't be subscribed to", 400);

		const sub = {
			id: crypto.randomUUID(),
			user_id: c.get("user").id!,
			url,
			timezone: body.timezone || null,
			cursor: null,
			events_json: "[]",
		};
		const db = c.env.DB;
		try {
			const { meta } = await db
				.prepare(
					"INSERT INTO subscriptions (id, user_id, url, timezone) SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM subscriptions WHERE user_id = ?) < ?",
				)
				.bind(
					sub.id,
					sub.user_id,
					sub.url,
					sub.timezone,
					sub.user_id,
					MAX_SUBSCRIPTIONS,
				)
				.run();
			if (!meta.changes)
				return respondError(
					c,
					`Limit of ${MAX_SUBSCRIPTIONS} subscriptions reached`,
					403,
				);
		} catch {
			return respondError(c, "Already subscribed", 409);
		}
		c.executionCtx.waitUntil(
			runSubscription(c.env, [sub], c.executionCtx).catch((err) => {
				track("subscription.poll", {
					ok: false,
					detail: { url: sub.url, error: errorMessage(err) },
				});
				return db
					.prepare("DELETE FROM subscriptions WHERE id = ?")
					.bind(sub.id)
					.run();
			}),
		);
		return c.json(createSuccessResponse({ id: sub.id }), 202);
	});

	/** Re-adds upcoming subscribed events missing from the list (addLink skips existing ones). */
	api.post("/subscriptions/restore", async (c) => {
		const user = c.get("user");
		try {
			const { results } = await c.env.DB.prepare(
				`SELECT value FROM subscriptions, json_each(events_json) WHERE user_id = ? AND ${UPCOMING}`,
			)
				.bind(user.id)
				.all<{ value: string }>();
			const links = D1LinkService.create(c.env, user);
			const entries = await Promise.all(
				results.map(({ value }) => {
					const { url, details } = JSON.parse(value);
					return links.addLink(url, details);
				}),
			);
			return c.json(createSuccessResponse(entries));
		} catch (error) {
			return handleApiError(c, error, "Failed to restore events");
		}
	});

	/** Checks one subscription now instead of waiting for the daily poll. */
	api.post("/subscriptions/:id/refresh", async (c) => {
		const db = c.env.DB;
		const sub = await db
			.prepare(
				"SELECT id, user_id, url, timezone, cursor, events_json FROM subscriptions WHERE id = ? AND user_id = ?",
			)
			.bind(c.req.param("id"), c.get("user").id)
			.first<Subscription>();
		if (!sub) return respondError(c, "Subscription not found", 404);
		try {
			await runSubscription(c.env, [sub], c.executionCtx);
			return c.body(null, 204);
		} catch (error) {
			await db
				.prepare(
					"UPDATE subscriptions SET last_run_at = CURRENT_TIMESTAMP, last_error = ? WHERE id = ?",
				)
				.bind(errorMessage(error), sub.id)
				.run();
			return handleApiError(c, error, "Failed to check subscription");
		}
	});

	api.delete("/subscriptions/:id", async (c) => {
		await c.env.DB.prepare(
			"DELETE FROM subscriptions WHERE id = ? AND user_id = ?",
		)
			.bind(c.req.param("id"), c.get("user").id)
			.run();
		return c.body(null, 204);
	});
};
