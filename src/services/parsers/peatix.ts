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
			startDate: start?.slice(0, 10),
			endDate: toIso(e.datetimeEnd)?.slice(0, 10),
			startTime: e.datetime?.slice(11, 16),
			endTime: e.datetimeEnd?.slice(11, 16),
			timezone: e.timezoneId,
			sortDateTime: start,
			isPhysicalLocation: !!e.venueName,
		};
	}
}
