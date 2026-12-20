import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezonePlugin from "dayjs/plugin/timezone";
import type { RecurrenceInfo } from "../../common/types";
import { resolveTimezone } from "./datetime-server";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

/** Generates an iCal RRULE string from recurrence data. */
export function generateRecurrenceRule(
	recurrence: RecurrenceInfo,
	startDate?: string,
	startTime?: string,
	timezone?: string,
): string | undefined {
	if (!recurrence.frequency) return undefined;

	const parts: string[] = [`FREQ=${recurrence.frequency.toUpperCase()}`];

	if (recurrence.interval && recurrence.interval > 1) {
		parts.push(`INTERVAL=${recurrence.interval}`);
	}

	if (recurrence.days?.length && recurrence.frequency === "weekly") {
		parts.push(`BYDAY=${recurrence.days.join(",")}`);
	}

	if (
		recurrence.frequency === "monthly" &&
		startDate &&
		!recurrence.days?.length
	) {
		const day = parseInt(startDate.split("-")[2], 10);
		if (!Number.isNaN(day)) parts.push(`BYMONTHDAY=${day}`);
	}

	if (recurrence.until) {
		const localStr = `${recurrence.until} ${startTime || "00:00"}`;
		const parsed = (dayjs.tz as any)(
			localStr,
			"YYYY-MM-DD HH:mm",
			resolveTimezone(timezone),
		);
		if (parsed.isValid())
			parts.push(`UNTIL=${parsed.utc().format("YYYYMMDD[T]HHmmss[Z]")}`);
	} else if (recurrence.count) {
		parts.push(`COUNT=${recurrence.count}`);
	}

	return parts.join(";");
}
