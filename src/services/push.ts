import { buildPushPayload } from "@block65/webcrypto-web-push";
import dayjs from "dayjs";
import timezonePlugin from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { eventsByDay, startTimeOf } from "../../common/utils/event";
import type { ServerUser } from "../utils/auth";
import { D1LinkService } from "./links";
import { errorMessage, track } from "./metrics";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const MORNING_HOUR = 8;

type PushRow = {
	endpoint: string;
	user_id: string;
	keys_json: string;
	timezone: string;
};

const base64url = (s: string) =>
	btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytes = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));

/** VAPID keys from the private JWK; browsers subscribe with the public one. */
export const vapid = (env: Env) => {
	const { x, y, d } = JSON.parse(env.VAPID_PRIVATE_JWK);
	return {
		subject: env.PUBLIC_WORKER_URL,
		publicKey: base64url(`\x04${bytes(x)}${bytes(y)}`),
		privateKey: d,
	};
};

/**
 * Pushes each subscribed browser its local day's events at MORNING_HOUR, in the Declarative
 * Web Push shape (Safari and Firefox show it natively; sw.js shows it elsewhere). Days without
 * events send nothing, and endpoints the push service has revoked (404/410) are dropped.
 */
export const sendMorningSummaries = async (env: Env, now: number) => {
	const { results } = await env.DB.prepare(
		"SELECT endpoint, user_id, keys_json, timezone FROM push_subscriptions",
	).all<PushRow>();
	await Promise.all(
		results.map(async (row) => {
			try {
				const local = dayjs(now).tz(row.timezone);
				if (local.hour() !== MORNING_HOUR) return;
				const day = local.format("YYYY-MM-DD");
				const entries = await D1LinkService.create(env, {
					id: row.user_id,
				} as ServerUser).getLinks();
				const today = eventsByDay(entries, dayjs(day), dayjs(day)).get(day);
				if (!today?.length) return;

				const n = today.length;
				const payload = await buildPushPayload(
					{
						data: {
							web_push: 8030,
							notification: {
								title: `${n} event${n === 1 ? "" : "s"} today`,
								body: today
									.map((e) =>
										[startTimeOf(e)?.format("h:mm A"), e.details?.title]
											.filter(Boolean)
											.join("  "),
									)
									.join("\n"),
								tag: "today",
								navigate: env.PUBLIC_WORKER_URL,
								app_badge: String(n),
							},
						},
						// A summary held for an offline device is dropped after the morning.
						options: { ttl: 4 * 3600, topic: "today" },
					},
					{
						endpoint: row.endpoint,
						expirationTime: null,
						keys: JSON.parse(row.keys_json),
					},
					vapid(env),
				);
				const res = await fetch(row.endpoint, payload);
				if (res.status === 404 || res.status === 410)
					await env.DB.prepare(
						"DELETE FROM push_subscriptions WHERE endpoint = ?",
					)
						.bind(row.endpoint)
						.run();
				track("push", {
					ok: res.ok,
					detail: { status: res.status, events: n },
				});
			} catch (err) {
				track("push", { ok: false, detail: { error: errorMessage(err) } });
			}
		}),
	);
};
