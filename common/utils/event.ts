import dayjs from "dayjs";
import { EVENT_CONSTANTS, MAPS_BASE_URL } from "../constants";
import type { LinkEntry } from "../types";
import { DATE_FORMAT, parseDisplayDateTime, parseTime } from "./datetime";

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const MAX_SPAN_DAYS = 31;

export function getMapLink(location?: string): string | undefined {
	const trimmed = location?.trim();
	if (
		!trimmed ||
		trimmed.toLowerCase() === EVENT_CONSTANTS.LOCATION_TBD.toLowerCase()
	) {
		return undefined;
	}
	return `${MAPS_BASE_URL}${encodeURIComponent(trimmed)}`;
}

export const startOf = (e: LinkEntry) =>
	e.details?.startDate || parseDisplayDateTime(e.details?.date).startDate;

export const startTimeOf = (e: LinkEntry) =>
	parseTime(e.details?.startTime || e.details?.time?.split(" - ")[0]);

const minutes = (e: LinkEntry) => {
	const t = startTimeOf(e);
	return t ? t.hour() * 60 + t.minute() : 24 * 60;
};

/** Dates in [from, to] a repeating entry falls on. */
const occurrences = (e: LinkEntry, from: dayjs.Dayjs, to: dayjs.Dayjs) => {
	const start = dayjs(startOf(e));
	const rec = e.details?.recurrence;
	if (!start.isValid() || !rec) return [];
	const until = rec.until ? dayjs(rec.until) : null;
	const interval = rec.interval || 1;
	const days: string[] = [];
	for (let d = from; !d.isAfter(to, "day"); d = d.add(1, "day")) {
		if (d.isBefore(start, "day") || (until && d.isAfter(until, "day")))
			continue;
		const hit =
			rec.frequency === "daily"
				? d.diff(start, "day") % interval === 0
				: rec.frequency === "weekly"
					? (rec.days?.length
							? rec.days.includes(WEEKDAY_CODES[d.day()])
							: d.day() === start.day()) &&
						Math.floor(d.startOf("week").diff(start.startOf("week"), "week")) %
							interval ===
							0
					: rec.frequency === "monthly"
						? d.date() === start.date()
						: d.date() === start.date() && d.month() === start.month();
		if (hit) days.push(d.format(DATE_FORMAT));
	}
	return days;
};

/** Entries by day for [from, to], each day sorted by start time. */
export const eventsByDay = (
	entries: LinkEntry[],
	from: dayjs.Dayjs,
	to: dayjs.Dayjs,
) => {
	const days = new Map<string, LinkEntry[]>();
	const add = (day: string, e: LinkEntry) =>
		days.set(day, [...(days.get(day) ?? []), e]);

	for (const e of entries) {
		const d = e.details;
		if (!d) continue;
		if (d.title === EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE) continue;
		if (d.isRepeating) {
			for (const day of occurrences(e, from, to)) add(day, e);
			continue;
		}
		const start = dayjs(startOf(e));
		if (!start.isValid()) continue;
		const end = dayjs(d.endDate || start);
		const last = end.isAfter(start.add(MAX_SPAN_DAYS, "day"))
			? start.add(MAX_SPAN_DAYS, "day")
			: end;
		for (
			let day = start.isBefore(from) ? from : start;
			!day.isAfter(last, "day") && !day.isAfter(to, "day");
			day = day.add(1, "day")
		)
			add(day.format(DATE_FORMAT), e);
	}
	for (const list of days.values())
		list.sort((a, b) => minutes(a) - minutes(b));
	return days;
};
