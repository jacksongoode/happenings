/**
 * Luma Parser
 *
 * Luma's Next.js pages hydrate from `api.lu.ma/url?url=<slug>`, the same
 * payload embedded as `__NEXT_DATA__.props.pageProps.initialData`. We call the
 * API directly (~10x smaller than the HTML) and read `__NEXT_DATA__` when the
 * fetcher falls back to the page.
 */

import dayjs from "dayjs";
import timezonePlugin from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import type { EntryDetails } from "../../../common/types";
import { parseIsoDateTime } from "../../../common/utils/datetime";
import { isLumaUrl } from "../../../common/utils/url";
import { networkRequest, relayFetch } from "../../utils/network";
import { PARSE_CACHE_TTL } from "../parse-cache";
import { findValueByKey, hydrationBlobs } from "./utils";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

/** Flatten a ProseMirror doc to text, one line per block. */
const proseText = (n: any): string =>
	n?.type === "text"
		? n.text
		: n?.type === "hard_break"
			? "\n"
			: (n?.type === "list_item" ? "• " : "") +
				(n?.content ?? [])
					.map(proseText)
					.join(n?.type === "paragraph" || n?.type === "heading" ? "" : "\n");

const money = (cents: number, currency: string) =>
	new Intl.NumberFormat("en-US", {
		style: "currency",
		currency,
		minimumFractionDigits: 0,
	}).format(cents / 100);

/** A page's payload, from the API or the page's own hydration data. */
const payload = (content: string | Record<string, any>) =>
	typeof content === "string"
		? findValueByKey(hydrationBlobs(content), "initialData")
		: content;

/**
 * The calendar behind a Luma calendar page, or null for events and other pages.
 * Calendars are cached, so daily refreshes don't fetch (and relay) the page.
 */
export const lumaCalendar = async (url: string, env: Env) => {
	if (!isLumaUrl(url)) return null;
	const key = `luma-calendar:${new URL(url).pathname.toLowerCase()}`;
	const cached = await env.HAPPENINGS.get<any>(key, "json").catch(() => null);
	if (cached) return cached;
	const fetched = await new LumaParser()
		.fetchContent(url, env.SCRAPINGANT_API_KEY)
		.catch(() => null);
	const root = fetched && payload(fetched.content);
	if (root?.kind !== "calendar") return null;
	const { api_id, slug, name, avatar_url } = root.data.calendar;
	const cal = { api_id, slug, name, avatar_url };
	await env.HAPPENINGS.put(key, JSON.stringify(cal), {
		expirationTtl: PARSE_CACHE_TTL,
	});
	return cal;
};

export class LumaParser {
	async fetchContent(url: string, relayApiKey?: string) {
		const slug = new URL(url).pathname.split("/").filter(Boolean).pop();
		if (!slug) throw new Error("Invalid Luma URL");
		const res = await networkRequest(
			`https://api.lu.ma/url?url=${encodeURIComponent(slug)}`,
			{ headers: { Accept: "application/json" } },
		).catch(() => null);
		if (res?.ok) return { content: (await res.json()) as any };
		// Luma rate-limits Workers egress; the relayed page embeds the same payload.
		const html = await relayFetch(url, relayApiKey);
		if (!html) throw new Error(`Luma API: ${res?.status}`);
		return { content: html };
	}

	parseContent(content: string | Record<string, any>): EntryDetails | null {
		const root = payload(content);
		const d = root?.kind === "event" ? root.data : null;
		const e = d?.event;
		if (!e?.name) return null;

		const local = (iso?: string) =>
			iso ? dayjs.utc(iso).tz(e.timezone).format() : undefined;
		const start = local(e.start_at);
		const { date: startDate, time: startTime } = parseIsoDateTime(start);
		const { date: endDate, time: endTime } = parseIsoDateTime(local(e.end_at));

		const geo = e.geo_address_info ?? {};
		const p = d.ticket_info?.price;
		const price = d.ticket_info?.is_free
			? "Free"
			: p &&
				(p.is_flexible
					? `Pay what you want (suggested ${money(p.cents, p.currency)})`
					: money(p.cents, p.currency));
		const spots = d.ticket_info?.spots_remaining;

		return {
			title: e.name,
			description: proseText(d.description_mirror).trim() || undefined,
			location_title: geo.address,
			location: geo.full_address ?? geo.city_state,
			organizer: d.hosts?.map((h: any) => h.name).join(", ") || undefined,
			price:
				[
					price,
					d.ticket_info?.is_sold_out
						? "sold out"
						: spots && `${spots} spots left`,
				]
					.filter(Boolean)
					.join(", ") || undefined,
			image: e.cover_url,
			startDate,
			endDate,
			startTime,
			endTime,
			timezone: e.timezone,
			time: [startTime, endTime].filter(Boolean).join(" - ") || undefined,
			sortDateTime: start,
			isPhysicalLocation: e.location_type === "offline",
			url: `https://luma.com/${e.url}`,
		};
	}
}
