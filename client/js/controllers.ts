import dayjs from "dayjs";
import { EVENT_CONSTANTS } from "../../common/constants";
import type { EntryDetails, LinkEntry } from "../../common/types";
import {
	DISPLAY_DATE_FORMAT,
	isDateInPast,
	parseDisplayDateTime,
} from "../../common/utils/datetime";

function createLocalDate(dateStr: string | undefined): dayjs.Dayjs {
	if (!dateStr || dateStr === EVENT_CONSTANTS.DATE_TBD) {
		return dayjs(EVENT_CONSTANTS.FALLBACK_DATE);
	}

	const { startDate } = parseDisplayDateTime(dateStr);
	return dayjs(startDate || EVENT_CONSTANTS.FALLBACK_DATE);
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
		const dateStr = eventDate.format(DISPLAY_DATE_FORMAT);
		if (dateStr !== currentDate) {
			currentGroup = { date: eventDate, entries: [], dateStr };
			groups.push(currentGroup);
			currentDate = dateStr;
		}
		currentGroup?.entries.push(entry);
	});
	return groups;
};

/** True when an entry belongs in the collapsed Past Events section. */
export const isPastEvent = (details?: EntryDetails | null): boolean => {
	if (!details?.date || details.date === EVENT_CONSTANTS.DATE_TBD) return false;
	return isDateInPast(details.endDate || details.startDate || details.date);
};
