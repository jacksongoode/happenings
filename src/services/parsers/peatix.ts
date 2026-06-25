import { parseIsoDateTime } from "../../../common/utils/datetime";
import { networkRequest } from "../../utils/network";

export class PeatixParser {
	async fetchContent(url: string) {
		const id = new URL(url).pathname.match(/\/event\/(\d+)/)?.[1];
		if (!id) throw new Error("Invalid Peatix URL");
		const res = await networkRequest(
			`https://peatix.com/event/${id}/get_view_data`,
			{ headers: { Accept: "application/json" } },
		);
		if (!res.ok) throw new Error(`Peatix API: ${res.status}`);
		return { content: (await res.json()) as any, type: "json" as const };
	}

	parseContent(content: any) {
		const e = content?.json_data?.event;
		if (!e?.name) return null;
		const toIso = (dt: string) => dt?.replace(" ", "T");
		const start = toIso(e.datetime);
		const end = toIso(e.datetimeEnd);
		const { date: startDate, time: startTime } = parseIsoDateTime(start);
		const { date: endDate, time: endTime } = parseIsoDateTime(end);

		return {
			title: e.name,
			description: e.description
				?.replace(/<[^>]+>/g, " ")
				.replace(/\s+/g, " ")
				.trim(),
			location_title: e.venueName,
			location:
				[e.venueName, e.venueAddress].filter(Boolean).join(", ") || undefined,
			organizer: e.pod?.name,
			image: e.coverUrl,
			startDate,
			endDate,
			startTime,
			endTime,
			timezone: e.timezoneId,
			sortDateTime: start,
			isPhysicalLocation: !!e.venueName,
		};
	}
}
