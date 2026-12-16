import { icsEvents, icsProp } from "../../../common/utils/ics";
import { icsFeedUrl } from "../../../common/utils/url";
import { networkRequest } from "../../utils/network";
import type { Source } from "./index";

// Feeds can list their whole history; only the soonest upcoming are parsed.
const MAX_EVENTS = 20;

/**
 * An iCalendar feed's upcoming events. It lists what is current, so every
 * item is new as of this poll; events already recorded are skipped.
 */
export const ics: Source = {
	resolve: icsFeedUrl,

	async poll(url, _env, timezone) {
		const res = await networkRequest(url);
		const text = res.ok ? (await res.text()).trimStart() : "";
		if (!text.startsWith("BEGIN:VCALENDAR"))
			throw new Error(`Could not read a calendar from ${url}`);
		const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
		const now = Date.now();
		return {
			label: icsProp(text, "X-WR-CALNAME") ?? new URL(url).hostname,
			events: true,
			items: icsEvents(text, timezone)
				.map((block) => ({
					block,
					day: icsProp(block, "DTSTART")?.slice(0, 8),
				}))
				.filter(
					({ block, day }) =>
						day && day >= today && icsProp(block, "STATUS") !== "CANCELLED",
				)
				.sort((a, b) => a.day!.localeCompare(b.day!))
				.slice(0, MAX_EVENTS)
				.map(({ block }) => {
					const page = new URL(url);
					page.searchParams.set("event", icsProp(block, "UID") ?? "");
					return {
						// Luma feeds link each event page only in its description.
						url:
							icsProp(block, "URL") ??
							icsProp(block, "DESCRIPTION")?.match(
								/https:\/\/(?:lu\.ma|luma\.com)\/[\w-]+/,
							)?.[0] ??
							page.href,
						at: now,
						text: block,
					};
				}),
		};
	},
};
