import { PARSE_CACHE_TTL } from "../parse-cache";
import { LumaParser, lumaPayload } from "../parsers/luma";
import { ics } from "./ics";
import type { Source } from "./index";

/** The calendar behind a calendar page, or null for events; cached, so refreshes don't relay. */
export const lumaCalendar = async (url: string, env: Env) => {
	const key = `luma-calendar:${new URL(url).pathname.toLowerCase()}`;
	const cached = await env.HAPPENINGS.get<any>(key, "json").catch(() => null);
	if (cached) return cached;
	const fetched = await new LumaParser()
		.fetchContent(url, env.SCRAPINGANT_API_KEY)
		.catch(() => null);
	const root = fetched && lumaPayload(fetched.content);
	if (root?.kind !== "calendar") return null;
	await env.HAPPENINGS.put(key, JSON.stringify(root.data.calendar), {
		expirationTtl: PARSE_CACHE_TTL,
	});
	return root.data.calendar;
};

/** A Luma calendar: its name and avatar, with the events of its iCalendar feed. */
export const luma: Source = {
	async resolve(url, env) {
		const cal = await lumaCalendar(url, env);
		return cal && `https://luma.com/${cal.slug ?? `calendar/${cal.api_id}`}`;
	},

	async poll(url, env, timezone) {
		const cal = await lumaCalendar(url, env);
		if (!cal) throw new Error(`Could not read a Luma calendar from ${url}`);
		const feed = await ics.poll(
			`https://api.lu.ma/ics/get?entity=calendar&id=${cal.api_id}`,
			env,
			timezone,
		);
		return { ...feed, label: cal.name, icon: cal.avatar_url };
	},
};
