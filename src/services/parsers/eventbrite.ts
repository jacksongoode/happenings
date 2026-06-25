/** Eventbrite Parser — extracts from OG tags and event meta properties. */

import type { LinkEntry } from "../../../common/types";
import { parseIsoDateTime } from "../../../common/utils/datetime";
import { extractString, getOgData } from "./utils";

export class EventbriteParser {
	parseContent(content: string | Record<string, any>): LinkEntry["details"] {
		const html = typeof content === "string" ? content : "";
		const og = getOgData(html);
		if (!og.title) return null;

		const startIso = extractString(
			html,
			/property="event:start_time" content="([^"]+)"/i,
		);
		const endIso = extractString(
			html,
			/property="event:end_time" content="([^"]+)"/i,
		);
		const location = extractString(
			html,
			/name="twitter:data1" content="([^"]+)"/i,
		);
		const { date: startDate, time: startTime } = parseIsoDateTime(startIso);
		const { date: endDate, time: endTime } = parseIsoDateTime(endIso);

		return {
			title: og.title,
			description: og.description,
			location,
			image: og.image,
			startDate,
			endDate,
			startTime,
			endTime,
			time: [startTime, endTime].filter(Boolean).join(" - ") || undefined,
			sortDateTime: startIso,
			url: og.url,
		};
	}
}
