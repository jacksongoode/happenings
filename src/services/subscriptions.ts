import type { EntryDetails, LinkEntry } from "../../common/types";
import { normalizeEventUrl } from "../../common/utils/url";
import type { ServerUser } from "../utils/auth";
import { EventParserService } from "./ai-orchestrator";
import { D1LinkService } from "./links";
import { errorMessage, track } from "./metrics";
import { cacheDetails, getCachedDetails, isOver } from "./parse-cache";
import { getSource } from "./sources";

export interface Subscription {
	id: string;
	user_id: string;
	url: string;
	timezone: string | null;
	cursor: string | null;
	events_json: string;
}

const BACKFILL_MS = 30 * 24 * 3600 * 1000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const DECIDER = "perplexity/pplx-decider-v1.3:free";
// Posts less likely than this to be events skip the full parse.
const MIN_EVENT_CHANCE = 0.2;
const IS_EVENT = {
	type: "noul",
	instructions: "The post announces a specific event at a set date or time",
	criteria: {
		true: "A show, party, class, talk, market or meetup at a particular time",
		false:
			"News, a product or menu, opening hours, a recap of a past event, or general promotion",
	},
};

// Fetched once and inlined: the decider reads no remote images.
const dataUrl = async (url?: string) => {
	const res = url ? await fetch(url).catch(() => null) : null;
	if (!res?.ok) return undefined;
	const type = res.headers.get("Content-Type") || "image/jpeg";
	return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
};

/** Whether a decision model thinks a post may be an event; yes if it is unavailable. */
const mayBeEvent = async (
	text: string,
	image: string | undefined,
	env: Env,
) => {
	const start = Date.now();
	const res = await fetch("https://openrouter.ai/api/alpha/decisions", {
		method: "POST",
		headers: {
			Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			model: DECIDER,
			state: image
				? [text, { type: "image_url", image_url: { url: image } }]
				: text,
			questions: { event: IS_EVENT },
		}),
	}).catch(() => null);
	const chance = res?.ok
		? (await res.json<any>().catch(() => null))?.answers?.event?.noul
		: undefined;
	track("ai.decider", {
		ok: chance !== undefined,
		ms: Date.now() - start,
		detail: { status: res?.status, chance },
	});
	return (chance ?? 1) >= MIN_EVENT_CHANCE;
};

/**
 * Polls one subscribed page for all of its subscribers: each new item is
 * parsed once, then added for every subscriber that has not seen it.
 */
export const runSubscription = async (
	env: Env,
	subs: Subscription[],
	ctx?: ExecutionContext,
) => {
	const { url, timezone, user_id } = subs[0];
	const start = Date.now();
	const source = await getSource(url)!.poll(url, env, timezone ?? undefined);
	const { label, items } = source;
	// A new subscriber starts from the backfill window.
	const seen = (sub: Subscription) =>
		Math.max(Number(sub.cursor ?? 0), Date.now() - BACKFILL_MS);
	const since = Math.min(...subs.map(seen));

	const parser = EventParserService.create(env, user_id);
	const found = await Promise.all(
		items
			.filter((item) => item.at > since)
			.map(async (item) => {
				// Another subscriber or a pasted link may already have parsed it.
				let details = await getCachedDetails(env.HAPPENINGS, item.url);
				if (!details) {
					const image = await dataUrl(item.image);
					if (
						!source.events &&
						!(await mayBeEvent(item.text ?? "", image, env))
					)
						return null;
					details = await parser.parseEventDetails(
						item.url,
						timezone ?? undefined,
						undefined,
						env.PUBLIC_WORKER_URL,
						ctx,
						item.text,
						day(item.at),
						image,
					);
					if (!details?.startDate || details.isEvent === false) return null;
					// Backfilled posts may announce events that are already over.
					if (isOver(details)) return null;
					if (item.image)
						details.image =
							(await parser.fetcher.persistImage(
								item.image,
								env.PUBLIC_WORKER_URL,
							)) ?? details.image;
					await cacheDetails(env.HAPPENINGS, item.url, details);
				} else if (isOver(details)) return null;
				return { ...item, details };
			}),
	);
	const events = found.filter((e) => !!e);
	// Remote icon URLs may expire, so keep a copy (content-addressed, so one per picture).
	const icon =
		(source.icon &&
			(await parser.fetcher.persistImage(
				source.icon,
				env.PUBLIC_WORKER_URL,
			))) ||
		undefined;
	const cursor = Math.max(0, ...items.map((item) => item.at));

	for (const sub of subs) {
		const links = D1LinkService.create(env, { id: sub.user_id } as ServerUser);
		const recorded = new Set(
			(JSON.parse(sub.events_json) as LinkEntry[]).map((e) => e.url),
		);
		const added: LinkEntry[] = await Promise.all(
			events
				.filter(
					(e) => e.at > seen(sub) && !recorded.has(normalizeEventUrl(e.url)),
				)
				.map((e) =>
					links.addLink(e.url, {
						...e.details,
						via: label,
						icon,
						timezone: e.details.timezone || sub.timezone || undefined,
					}),
				),
		);
		// Upcoming events are kept so deleted ones can be restored.
		const kept = [...(JSON.parse(sub.events_json) as LinkEntry[]), ...added]
			.filter(({ details }) => (details?.startDate ?? "") >= day(Date.now()))
			.map((e) => ({
				url: e.url,
				details: {
					...e.details,
					icon: icon ?? e.details?.icon,
				} as EntryDetails,
			}));
		// Earlier events from this source pick up the current icon too.
		if (icon)
			await env.DB.prepare(
				"UPDATE happenings SET details_json = json_set(details_json, '$.icon', ?) WHERE user_id = ? AND json_extract(details_json, '$.via') = ?",
			)
				.bind(icon, sub.user_id, label)
				.run();
		await env.DB.prepare(
			"UPDATE subscriptions SET label = ?, cursor = ?, last_run_at = CURRENT_TIMESTAMP, last_error = NULL, events_json = ? WHERE id = ?",
		)
			.bind(
				label,
				String(Math.max(cursor, Number(sub.cursor ?? 0))),
				JSON.stringify(kept),
				sub.id,
			)
			.run();
	}
	track("subscription.poll", {
		ok: true,
		ms: Date.now() - start,
		detail: { url, posts: items.length, events: events.length },
	});
};

/** Queues each subscribed page, so every poll gets its own invocation's subrequest budget. */
export const runSubscriptions = async (env: Env) => {
	const { results } = await env.DB.prepare(
		"SELECT DISTINCT url FROM subscriptions",
	).all<{ url: string }>();
	for (let i = 0; i < results.length; i += 100)
		await env.SUBSCRIPTIONS.sendBatch(
			results.slice(i, i + 100).map(({ url }) => ({ body: url })),
		);
};

/** Polls a queued page; a failure is recorded and retried later. */
export const pollQueued = async (
	batch: MessageBatch<string>,
	env: Env,
	ctx: ExecutionContext,
) => {
	for (const msg of batch.messages) {
		const url = msg.body;
		const { results } = await env.DB.prepare(
			"SELECT id, user_id, url, timezone, cursor, events_json FROM subscriptions WHERE url = ?",
		)
			.bind(url)
			.all<Subscription>();
		if (!results.length) continue;
		await runSubscription(env, results, ctx).catch(async (err) => {
			const error = errorMessage(err);
			track("subscription.poll", {
				ok: false,
				detail: { url, error, attempt: msg.attempts },
			});
			await env.DB.prepare(
				"UPDATE subscriptions SET last_run_at = CURRENT_TIMESTAMP, last_error = ? WHERE url = ?",
			)
				.bind(error, url)
				.run();
			msg.retry();
		});
	}
};
