import { PARSE_CACHE_TTL } from "../parse-cache";
import { LumaParser, lumaPayload } from "../parsers/luma";
import { ics } from "./ics";
import type { Source } from "./index";

/** The calendar behind a calendar page, or null for events; cached either way, so checks don't relay again. */
export const lumaCalendar = async (url: string, env: Env) => {
	const key = `luma-calendar:${new URL(url).pathname.toLowerCase()}`;
	let cal = await env.HAPPENINGS.get<any>(key, "json").catch(() => null);
	if (!cal) {
		const fetched = await new LumaParser()
			.fetchContent(url, env.SCRAPINGANT_API_KEY)
			.catch(() => null);
		const root = fetched && lumaPayload(fetched.content);
		if (!root) return null;
		cal = root.kind === "calendar" ? root.data.calendar : {};
		await env.HAPPENINGS.put(key, JSON.stringify(cal), {
			expirationTtl: PARSE_CACHE_TTL,
		});
	}
	return cal.api_id ? cal : null;
};

/** A Luma calendar: its name and avatar, with the events of its iCalendar feed, linked to their pages. */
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
		const items = feed.items.map((item) => ({
			...item,
			url:
				item.text?.match(/https:\/\/(?:lu\.ma|luma\.com)\/[\w-]+/)?.[0] ??
				item.url,
		}));
		return { ...feed, label: cal.name, icon: cal.avatar_url, items };
	},
};
