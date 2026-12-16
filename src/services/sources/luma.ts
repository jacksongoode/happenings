import { lumaCalendar } from "../parsers/luma";
import { ics } from "./ics";
import type { Source } from "./index";

/** A Luma calendar: its name and avatar, with the events of its iCalendar feed. */
export const luma: Source = {
	async poll(url, env, timezone) {
		const cal = await lumaCalendar(url, env.SCRAPINGANT_API_KEY);
		if (!cal) throw new Error(`Could not read a Luma calendar from ${url}`);
		const feed = await ics.poll(
			`https://api.lu.ma/ics/get?entity=calendar&id=${cal.api_id}`,
			env,
			timezone,
		);
		return { ...feed, label: cal.name, icon: cal.avatar_url };
	},
};
