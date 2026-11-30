import type { EntryDetails, LinkEntry } from "../../common/types";
import type { ServerUser } from "../utils/auth";
import { EventParserService } from "./ai-orchestrator";
import { D1LinkService } from "./links";
import { getSource } from "./sources";

export interface Subscription {
	id: string;
	user_id: string;
	url: string;
	timezone: string | null;
	cursor: string | null;
	events_json: string;
}

const BACKFILL_MS = 21 * 24 * 3600 * 1000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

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
	const source = await getSource(url)!.poll(url, env);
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
				const details =
					item.details ??
					(await parser.parseEventDetails(
						item.url,
						timezone ?? undefined,
						undefined,
						env.PUBLIC_WORKER_URL,
						ctx,
						item.text,
						day(item.at),
					));
				if (!details?.startDate || details.isEvent === false) return null;
				if (item.image)
					details.image =
						(await parser.fetcher.persistImage(
							item.image,
							env.PUBLIC_WORKER_URL,
						)) ?? details.image;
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
		const added: LinkEntry[] = await Promise.all(
			events
				.filter((e) => e.at > seen(sub))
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
};

export const runSubscriptions = async (env: Env, ctx: ExecutionContext) => {
	const { results } = await env.DB.prepare(
		"SELECT id, user_id, url, timezone, cursor, events_json FROM subscriptions",
	).all<Subscription>();
	const pages = Map.groupBy(results, (sub) => sub.url);
	let failed = 0;
	for (const [url, subs] of pages) {
		await runSubscription(env, subs, ctx).catch(async (err) => {
			failed++;
			console.error(`Subscription ${url} failed:`, err);
			await env.DB.prepare(
				"UPDATE subscriptions SET last_run_at = CURRENT_TIMESTAMP, last_error = ? WHERE url = ?",
			)
				.bind(String(err?.message ?? err), url)
				.run();
		});
	}
	if (failed && failed === pages.size)
		console.error("No subscribed page could be read; did a source change?");
};
