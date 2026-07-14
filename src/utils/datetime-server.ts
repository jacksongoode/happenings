import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import tzSoft from "timezone-soft";
import { EVENT_CONSTANTS } from "../../common/constants";
import {
	DATE_FORMAT,
	DISPLAY_DATE_FORMAT,
	DISPLAY_TIME_FORMAT,
	TIME_FORMATS,
} from "../../common/utils/datetime";

dayjs.extend(customParseFormat);

// AI parser may emit times with timezone suffixes like "7:30 PM PDT".
const TIME_PARSE_FORMATS = [
	...TIME_FORMATS.map((f) => `${f} Z`),
	...TIME_FORMATS,
];

const parseTime = (s: string) => {
	if (!s || s.toLowerCase() === "no specific time") return null;
	const p = dayjs(s, TIME_PARSE_FORMATS as unknown as string[], true);
	return p.isValid()
		? { formatted: p.format(DISPLAY_TIME_FORMAT), time: p }
		: null;
};

const IANA_TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));

/** Accepts abbreviations (PDT, JST) and IANA names (Asia/Tokyo); falls back to UTC. */
export const resolveTimezone = (tz?: string): string => {
	const trimmed = tz?.trim();
	if (!trimmed) return "UTC";
	return (
		tzSoft(trimmed)[0]?.iana ?? (IANA_TIMEZONES.has(trimmed) ? trimmed : "UTC")
	);
};

/** "a - b" when distinct, else the single value. Shared by date & time ranges. */
const rangeDisplay = (a: string, b: string): string =>
	a === b ? a : `${a} - ${b}`;

/** Split a dayjs value into its storage (ISO) and display representations. */
const fmtDay = (d: ReturnType<typeof dayjs>) => ({
	store: d.format(DATE_FORMAT),
	show: d.format(DISPLAY_DATE_FORMAT),
});

export function processDateInfo(d: any) {
	const tbd = { displayDate: EVENT_CONSTANTS.DATE_TBD };
	if (!d) return tbd;
	try {
		if (d.type === "single" && d.start) {
			const s = dayjs(d.start);
			if (s.isValid()) {
				const f = fmtDay(s);
				return { startDate: f.store, displayDate: f.show };
			}
		} else if (d.type === "range" && d.start && d.end) {
			const s = dayjs(d.start),
				e = dayjs(d.end);
			if (s.isValid() && e.isValid() && !e.isBefore(s, "day")) {
				const fs = fmtDay(s),
					fe = fmtDay(e);
				return {
					startDate: fs.store,
					endDate: fe.store,
					displayDate: rangeDisplay(fs.show, fe.show),
				};
			} else if (s.isValid()) {
				const f = fmtDay(s);
				return { startDate: f.store, displayDate: f.show };
			}
		} else if (d.type === "series" && d.dates?.[0]) {
			const s = dayjs(d.dates[0]);
			if (s.isValid()) {
				const f = fmtDay(s);
				return { startDate: f.store, displayDate: `${f.show} (Series)` };
			}
		}
	} catch {}
	return tbd;
}

export function processTimeInfo(t: any) {
	const tbd = { displayTime: EVENT_CONSTANTS.TIME_TBD };
	if (!t) return tbd;
	const s = t.start ? parseTime(t.start) : null,
		e = t.end ? parseTime(t.end) : null;
	try {
		if (t.type === "single" && s) {
			const r = { startTime: s.formatted, displayTime: s.formatted };
			if (e?.time.isAfter(s.time)) {
				r.endTime = e.formatted;
				if (e.formatted !== s.formatted)
					r.displayTime = rangeDisplay(s.formatted, e.formatted);
			}
			return r;
		} else if (t.type === "range" && s && e) {
			if (e.time.isAfter(s.time))
				return {
					startTime: s.formatted,
					endTime: e.formatted,
					displayTime: rangeDisplay(s.formatted, e.formatted),
				};
			return { startTime: s.formatted, displayTime: s.formatted };
		} else if (t.type === "multiple" && t.times?.[0]) {
			const f = parseTime(t.times[0]);
			if (f) return { startTime: f.formatted, displayTime: `${f.formatted} (Multiple Times)` };
		} else if (typeof t === "string") {
			const f = parseTime(t);
			if (f) return { startTime: f.formatted, displayTime: f.formatted };
		}
	} catch {}
	return tbd;
}
