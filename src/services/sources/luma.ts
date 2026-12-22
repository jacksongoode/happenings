import { PARSE_CACHE_TTL } from "../parse-cache";
import { LumaParser, lumaPayload } from "../parsers/luma";
import { ics } from "./ics";
import type { Source } from "./index";

/** A calendar page's calendar, cached so checks don't relay again. */
const lumaCalendar = async (url: string, env: Env) => {
	const key = `luma-calendar:${new URL(url).pathname.toLowerCase()}`;
	const cached = await env.HAPPENINGS.get<any>(key, "json").catch(() => null);
	if (cached?.api_id) return cached;
	const { content } = await new LumaParser().fetchContent(
		url,
		env.SCRAPINGANT_API_KEY,
	);
	const root = lumaPayload(content);
	if (root?.kind !== "calendar")
		throw new Error(`Could not read a Luma calendar from ${url}`);
	await env.HAPPENINGS.put(key, JSON.stringify(root.data.calendar), {
		expirationTtl: PARSE_CACHE_TTL,
	});
	return root.data.calendar;
};

/** A Luma calendar: its name and avatar, with the events of its iCalendar feed, fetched from their pages. */
export const luma: Source = {
	async poll(url, env, timezone) {
		const cal = await lumaCalendar(url, env);
		const feed = await ics.poll(
			`https://api.lu.ma/ics/get?entity=calendar&id=${cal.api_id}`,
			env,
			timezone,
		);
		const items = feed.items.map((item) => {
			const url = item.text?.match(
				/https:\/\/(?:lu\.ma|luma\.com)\/[\w-]+/,
			)?.[0];
			return url ? { ...item, url, text: undefined } : item;
		});
		return { ...feed, label: cal.name, icon: cal.avatar_url, items };
	},
};
