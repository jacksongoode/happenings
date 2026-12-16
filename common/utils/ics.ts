/**
 * The VEVENT blocks of an iCalendar file, with folded lines joined and UTC
 * times written as local ones in `timeZone` (default: this runtime's), since
 * the parser reads bare times as local.
 */
export const icsEvents = (
	ics: string,
	timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string[] =>
	ics
		.replace(/\r?\n[ \t]/g, "")
		.replace(
			/^(DTSTART|DTEND):(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/gm,
			(_, prop, y, mo, d, h, mi, s) => {
				const local = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`)
					.toLocaleString("sv-SE", { timeZone }) // "2026-12-18 19:00:00"
					.replace(/\D/g, "");
				return `${prop};TZID=${timeZone}:${local.slice(0, 8)}T${local.slice(8)}`;
			},
		)
		.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [];

/** A property's value, without its parameters. */
export const icsProp = (ics: string, name: string): string | undefined =>
	ics.match(new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, "m"))?.[1]?.trim() ||
	undefined;
