import { icsEvents, icsProp } from "../../../common/utils/ics";
import { networkRequest } from "../../utils/network";
import type { Source } from "./index";

// Feeds can list their whole history; only the soonest upcoming are parsed.
const MAX_EVENTS = 20;

/**
 * An iCalendar feed's upcoming events. It lists what is current, so every
 * item is new as of this poll; events already recorded are skipped.
 */
export const ics: Source = {
	async poll(url) {
		const res = await networkRequest(url);
		const text = res.ok ? (await res.text()).trimStart() : "";
		if (!text.startsWith("BEGIN:VCALENDAR"))
			throw new Error(`Could not read a calendar from ${url}`);
		const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
		const now = Date.now();
		return {
			label: icsProp(text, "X-WR-CALNAME") ?? new URL(url).hostname,
			items: icsEvents(text)
				.map((block) => ({
					block,
					day: icsProp(block, "DTSTART")?.slice(0, 8),
				}))
				.filter(({ day }) => day && day >= today)
				.sort((a, b) => a.day!.localeCompare(b.day!))
				.slice(0, MAX_EVENTS)
				.map(({ block }) => {
					const page = new URL(url);
					page.searchParams.set("event", icsProp(block, "UID") ?? "");
					return {
						url: icsProp(block, "URL") ?? page.href,
						at: now,
						text: block,
					};
				}),
		};
	},
};
