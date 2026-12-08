/** The VEVENT blocks of an iCalendar file, with folded lines joined. */
export const icsEvents = (ics: string): string[] =>
	ics.replace(/\r?\n[ \t]/g, "").match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [];

/** A property's value, without its parameters. */
export const icsProp = (ics: string, name: string): string | undefined =>
	ics.match(new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, "m"))?.[1]?.trim() ||
	undefined;
