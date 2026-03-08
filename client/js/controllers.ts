import dayjs from "dayjs";
import { EVENT_CONSTANTS } from "../../common/constants";
import type { LinkEntry } from "../../common/types";
import {
	parseDisplayDateTime,
	isDateInPast,
} from "../../common/utils/datetime";

export function createLocalDate(dateStr: string | undefined): dayjs.Dayjs {
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) {
		return dayjs(EVENT_CONSTANTS.FALLBACK_DATE);
	}

	const { startDate } = parseDisplayDateTime(dateStr);
	return dayjs(startDate || EVENT_CONSTANTS.FALLBACK_DATE);
}

export function isInPast(dateStr: string | undefined): boolean {
	return isDateInPast(dateStr);
}

export type DateGroup = {
	date: dayjs.Dayjs;
	entries: LinkEntry[];
	dateStr: string;
};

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
		if (!eventDate.isValid()) return;
		const dateStr = eventDate.format("ddd, MMM D, YYYY");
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
		const dateA = a.details?.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE;
		const dateB = b.details?.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE;
		return dateA.localeCompare(dateB);
	});
};
