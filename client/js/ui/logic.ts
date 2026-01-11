import { EVENT_CONSTANTS } from "../../../common/constants";
import type { LinkEntry } from "../../../common/types";
import { parseDisplayDateTime } from "../../../common/utils/datetime-utils";
import { isDateInPast } from "../../../common/utils/event-utils";

export function createLocalDate(dateStr: string | undefined): Date {
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) {
		return new Date(EVENT_CONSTANTS.FALLBACK_DATE);
	}

	const { startDate } = parseDisplayDateTime(dateStr);
	if (startDate) {
		const [year, month, day] = startDate.split("-").map(Number);
		return new Date(year, month - 1, day);
	}

	return new Date(EVENT_CONSTANTS.FALLBACK_DATE);
}

export function isInPast(dateStr: string | undefined): boolean {
	return isDateInPast(dateStr);
}

export type DateGroup = { date: Date; entries: LinkEntry[]; dateStr: string };

export const groupEntriesByDate = (
	entriesToGroup: LinkEntry[],
): DateGroup[] => {
	const groups: DateGroup[] = [];
	let currentDate: string | null = null;
	let currentGroup: DateGroup | null = null;

	entriesToGroup.forEach((entry) => {
		if (!entry.details?.date || entry.details.date === EVENT_CONSTANTS.DATE_TBD)
			return;
		const eventDate = createLocalDate(entry.details.date);
		if (Number.isNaN(eventDate.getTime())) return;
		const dateStr = eventDate.toDateString();
		if (dateStr !== currentDate) {
			currentGroup = { date: eventDate, entries: [], dateStr };
			groups.push(currentGroup);
			currentDate = dateStr;
		}
		currentGroup?.entries.push(entry);
	});
	return groups;
};

export const sortEntries = (entries: LinkEntry[]): LinkEntry[] => {
	return [...entries].sort((a, b) => {
		if (!a.details?.date || a.details.date === EVENT_CONSTANTS.DATE_TBD)
			return 1;
		if (!b.details?.date || b.details.date === EVENT_CONSTANTS.DATE_TBD)
			return -1;

		const dateA = createLocalDate(a.details.date);
		const dateB = createLocalDate(b.details.date);

		if (Number.isNaN(dateA.getTime())) return 1;
		if (Number.isNaN(dateB.getTime())) return -1;

		return dateA.getTime() - dateB.getTime();
	});
};
