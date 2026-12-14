import type { Hono } from "hono";
import { vapid } from "../../services/push";
import { createSuccessResponse, respondError } from "../helpers";
import type { AuthenticatedEnv } from "../index";

export const registerPushRoutes = (api: Hono<AuthenticatedEnv>) => {
	api.get("/push", (c) =>
		c.json(createSuccessResponse({ key: vapid(c.env).publicKey })),
	);

	/** Saves the browser's subscription; a re-sent endpoint moves to the signed-in user. */
	api.post("/push", async (c) => {
		const { endpoint, keys, timezone } = await c.req.json();
		if (!endpoint?.startsWith("https://") || !keys?.p256dh || !keys?.auth)
			return respondError(c, "Invalid push subscription", 400);
		await c.env.DB.prepare(
			"INSERT OR REPLACE INTO push_subscriptions (endpoint, user_id, keys_json, timezone) VALUES (?, ?, ?, ?)",
		)
			.bind(
				endpoint,
				c.get("user").id,
				JSON.stringify({ p256dh: keys.p256dh, auth: keys.auth }),
				timezone || "UTC",
			)
			.run();
		return c.body(null, 204);
	});
};
