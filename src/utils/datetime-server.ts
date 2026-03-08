import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import localizedFormat from "dayjs/plugin/localizedFormat";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { EVENT_CONSTANTS } from "../../common/constants";

dayjs.extend(customParseFormat);
dayjs.extend(localizedFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

const TIME_PARSE_FORMATS = [
	"h:mm A Z",
	"hh:mm A Z",
	"h A Z",
	"H:mm Z",
	"HH:mm Z",
	"h:mm A",
	"hh:mm A",
	"h A",
	"H:mm",
	"HH:mm",
];

function parseTime(s: string) {
	if (!s || s.toLowerCase() === "no specific time") return null;
	const p = dayjs(s, TIME_PARSE_FORMATS, true);
	return p.isValid() ? { formatted: p.format("hh:mm A"), time: p } : null;
}

export function processDateInfo(d: any) {
	let startDate: string | undefined,
		endDate: string | undefined,
		displayDate: string = EVENT_CONSTANTS.DATE_TBD;
	if (!d) return { displayDate };
	try {
		if (d.type === "single" && d.start) {
			const s = dayjs(d.start);
			if (s.isValid()) {
				startDate = s.format("YYYY-MM-DD");
				displayDate = s.format("ddd, MMM D, YYYY");
			}
		} else if (d.type === "range" && d.start && d.end) {
			const s = dayjs(d.start),
				e = dayjs(d.end);
			if (s.isValid() && e.isValid() && !e.isBefore(s, "day")) {
				startDate = s.format("YYYY-MM-DD");
				endDate = e.format("YYYY-MM-DD");
				displayDate =
					s.format("ddd, MMM D, YYYY") === e.format("ddd, MMM D, YYYY")
						? s.format("ddd, MMM D, YYYY")
						: `${s.format("ddd, MMM D, YYYY")} - ${e.format("ddd, MMM D, YYYY")}`;
			} else if (s.isValid()) {
				startDate = s.format("YYYY-MM-DD");
				displayDate = s.format("ddd, MMM D, YYYY");
			}
		} else if (d.type === "series" && d.dates?.[0]) {
			const s = dayjs(d.dates[0]);
			if (s.isValid()) {
				startDate = s.format("YYYY-MM-DD");
				displayDate = `${s.format("ddd, MMM D, YYYY")} (Series)`;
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
