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

export function processDateInfo(d: any) {
	let startDate: string | undefined,
		endDate: string | undefined,
		displayDate: string = EVENT_CONSTANTS.DATE_TBD;
	if (!d) return { displayDate };
	try {
		if (d.type === "single" && d.start) {
			const s = dayjs(d.start);
			if (s.isValid()) {
				startDate = s.format(DATE_FORMAT);
				displayDate = s.format(DISPLAY_DATE_FORMAT);
			}
		} else if (d.type === "range" && d.start && d.end) {
			const s = dayjs(d.start),
				e = dayjs(d.end);
			if (s.isValid() && e.isValid() && !e.isBefore(s, "day")) {
				startDate = s.format(DATE_FORMAT);
				endDate = e.format(DATE_FORMAT);
				displayDate =
					s.format(DISPLAY_DATE_FORMAT) === e.format(DISPLAY_DATE_FORMAT)
						? s.format(DISPLAY_DATE_FORMAT)
						: `${s.format(DISPLAY_DATE_FORMAT)} - ${e.format(DISPLAY_DATE_FORMAT)}`;
			} else if (s.isValid()) {
				startDate = s.format(DATE_FORMAT);
				displayDate = s.format(DISPLAY_DATE_FORMAT);
			}
		} else if (d.type === "series" && d.dates?.[0]) {
			const s = dayjs(d.dates[0]);
			if (s.isValid()) {
				startDate = s.format(DATE_FORMAT);
				displayDate = `${s.format(DISPLAY_DATE_FORMAT)} (Series)`;
			}
		}
	} catch {}
	return { startDate, endDate, displayDate };
}

export function processTimeInfo(t: any) {
	let startTime: string | undefined,
		endTime: string | undefined,
		displayTime: string = EVENT_CONSTANTS.TIME_TBD;
	if (!t) return { displayTime };
	const s = t.start ? parseTime(t.start) : null,
		e = t.end ? parseTime(t.end) : null;
	try {
		if (t.type === "single" && s) {
			startTime = s.formatted;
			displayTime = s.formatted;
			if (e?.time.isAfter(s.time)) {
				endTime = e.formatted;
				if (endTime !== startTime) displayTime = `${startTime} - ${endTime}`;
			}
		} else if (t.type === "range" && s && e) {
			startTime = s.formatted;
			if (e.time.isAfter(s.time)) {
				endTime = e.formatted;
				displayTime =
					startTime === endTime ? startTime : `${startTime} - ${endTime}`;
			} else {
				displayTime = startTime;
			}
		} else if (t.type === "multiple" && t.times?.[0]) {
			const f = parseTime(t.times[0]);
			if (f) {
				startTime = f.formatted;
				displayTime = `${f.formatted} (Multiple Times)`;
			}
		} else if (typeof t === "string") {
			const f = parseTime(t);
			if (f) {
				startTime = f.formatted;
				displayTime = f.formatted;
			}
		}
	} catch {}
	return { startTime, endTime, displayTime };
}
