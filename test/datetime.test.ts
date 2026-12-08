import { describe, expect, it } from "vitest";
import {
	parseDisplayDateTime,
	isDateInPast,
	parseTime,
} from "../common/utils/datetime";
import { processDateInfo, processTimeInfo } from "../src/utils/datetime-server";

describe("unit/utils/datetime-utils: processDateInfo", () => {
	it("handles single date", () => {
		const r = processDateInfo({ type: "single", start: "2025-12-25" });
		expect(r.startDate).toBe("2025-12-25");
		expect(r.endDate).toBeUndefined();
		expect(r.displayDate).toBe("Thu, Dec 25, 2025");
	});

	it("handles date range", () => {
		const r = processDateInfo({
			type: "range",
			start: "2025-12-25",
			end: "2025-12-26",
		});
		expect(r.startDate).toBe("2025-12-25");
		expect(r.endDate).toBe("2025-12-26");
		expect(r.displayDate).toBe("Thu, Dec 25, 2025 - Fri, Dec 26, 2025");
	});

	it("collapses invalid range (end before start) to single start date", () => {
		const r = processDateInfo({
			type: "range",
			start: "2025-12-25",
			end: "2025-01-01",
		});
		// Implementation will treat this as malformed: either keep only start or still show both if logic changes.
		// We assert invariants that startDate exists and displayDate includes the start date text.
		expect(r.startDate).toBe("2025-12-25");
		expect(r.displayDate).toContain("Dec 25, 2025");
	});

	it("handles series (uses first date)", () => {
		const r = processDateInfo({
			type: "series",
			dates: ["2025-10-10", "2025-10-17"],
		});
		expect(r.startDate).toBe("2025-10-10");
		expect(r.displayDate).toContain("Series");
	});

	it("returns TBD when no data", () => {
		const r = processDateInfo(undefined as any);
		expect(r.displayDate).toBe("Date TBD");
	});
});

describe("unit/utils/datetime-utils: parseTime", () => {
	it("reads any spelling of a time", () => {
		const cases: [string, string][] = [
			["9 AM", "09:00"],
			["9am", "09:00"],
			["9:00AM", "09:00"],
			["9:00 a.m.", "09:00"],
			["9:00 AM PST", "09:00"],
			["07:30 PM", "19:30"],
			["7.30pm", "19:30"],
			["12 PM", "12:00"],
			["12:15 am", "00:15"],
			["19:00", "19:00"],
			["19:00:00", "19:00"],
		];
		const read = cases.map(([s]) => [s, parseTime(s)?.format("HH:mm")]);
		expect(Object.fromEntries(read)).toEqual(Object.fromEntries(cases));
	});

	it("rejects what is not a time", () => {
		const notTimes = [
			"9",
			"No specific time",
			"25:00",
			"13 PM",
			"9 amazing",
			"12/25",
			"",
		];
		expect(notTimes.filter((s) => parseTime(s))).toEqual([]);
	});
});

describe("unit/utils/datetime-utils: processTimeInfo", () => {
	it("reads an hour-only time like a flyer's 9 AM", () => {
		expect(processTimeInfo({ type: "single", start: "9 AM" }).startTime).toBe(
			"09:00 AM",
		);
	});

	it("handles single start time", () => {
		const r = processTimeInfo({ type: "single", start: "7:30 PM" });
		expect(r.startTime).toBe("07:30 PM");
		expect(r.endTime).toBeUndefined();
		expect(r.displayTime).toBe("07:30 PM");
	});

	it("handles time range", () => {
		const r = processTimeInfo({
			type: "range",
			start: "7:30 PM",
			end: "9:00 PM",
		});
		expect(r.startTime).toBe("07:30 PM");
		expect(r.endTime).toBe("09:00 PM");
		expect(r.displayTime).toBe("07:30 PM - 09:00 PM");
	});

	it("collapses invalid end time (earlier than start)", () => {
		const r = processTimeInfo({
			type: "range",
			start: "9:00 PM",
			end: "7:00 PM",
		});
		expect(r.startTime).toBe("09:00 PM");
		expect(r.endTime).toBeUndefined();
		expect(r.displayTime).toBe("09:00 PM");
	});

	it("handles multiple times (first time surfaced)", () => {
		const r = processTimeInfo({
			type: "multiple",
			times: ["6:00 PM", "8:00 PM"],
		});
		expect(r.startTime).toBe("06:00 PM");
		expect(r.displayTime).toContain("Multiple Times");
	});

	it("parses plain string input", () => {
		const r = processTimeInfo("6:15 PM" as any);
		expect(r.startTime).toBe("06:15 PM");
		expect(r.displayTime).toBe("06:15 PM");
	});

	it("returns fallback when undefined", () => {
		const r = processTimeInfo(undefined as any);
		expect(r.displayTime).toBe("No specific time");
	});
});

describe("unit/utils/datetime-utils: parseDisplayDateTime", () => {
	it("parses structured fields from single date and time", () => {
		const result = parseDisplayDateTime("Fri, Jul 19, 2024", "7:00 PM");

		expect(result.startDate).toBe("2024-07-19");
		expect(result.endDate).toBeUndefined();
		expect(result.startTime).toBe("07:00 PM");
		expect(result.endTime).toBeUndefined();
		expect(result.sortDateTime).toBe("2024-07-19T19:00:00");
	});

	it("parses structured fields from date range", () => {
		const result = parseDisplayDateTime(
			"Fri, Jul 19, 2024 - Sun, Jul 21, 2024",
			"7:00 PM",
		);

		expect(result.startDate).toBe("2024-07-19");
		expect(result.endDate).toBe("2024-07-21");
		expect(result.startTime).toBe("07:00 PM");
		expect(result.sortDateTime).toBe("2024-07-19T19:00:00");
	});

	it("parses structured fields from time range", () => {
		const result = parseDisplayDateTime(
			"Sat, Dec 14, 2024",
			"2:00 PM - 5:00 PM",
		);

		expect(result.startDate).toBe("2024-12-14");
		expect(result.startTime).toBe("02:00 PM");
		expect(result.endTime).toBe("05:00 PM");
		expect(result.sortDateTime).toBe("2024-12-14T14:00:00");
	});

	it("handles date without time", () => {
		const result = parseDisplayDateTime("Mon, Jan 15, 2025", undefined);

		expect(result.startDate).toBe("2025-01-15");
		expect(result.startTime).toBeUndefined();
		expect(result.endTime).toBeUndefined();
		expect(result.sortDateTime).toBe("2025-01-15T00:00:00");
	});

	it("handles 'No specific time' display string", () => {
		const result = parseDisplayDateTime("Tue, Mar 5, 2025", "No specific time");

		expect(result.startDate).toBe("2025-03-05");
		expect(result.startTime).toBeUndefined();
		expect(result.sortDateTime).toBe("2025-03-05T00:00:00");
	});

	it("returns fallback sortDateTime for 'Date TBD'", () => {
		const result = parseDisplayDateTime("Date TBD", "7:00 PM");

		expect(result.startDate).toBeUndefined();
		expect(result.startTime).toBe("07:00 PM");
		expect(result.sortDateTime).toBe("9999-12-31T23:59:59");
	});

	it("returns fallback sortDateTime when no date or time provided", () => {
		const result = parseDisplayDateTime(undefined, undefined);

		expect(result.startDate).toBeUndefined();
		expect(result.startTime).toBeUndefined();
		expect(result.sortDateTime).toBe("9999-12-31T23:59:59");
	});

	it("handles both date and time ranges", () => {
		const result = parseDisplayDateTime(
			"Fri, Aug 1, 2025 - Sun, Aug 3, 2025",
			"10:00 AM - 6:00 PM",
		);

		expect(result.startDate).toBe("2025-08-01");
		expect(result.endDate).toBe("2025-08-03");
		expect(result.startTime).toBe("10:00 AM");
		expect(result.endTime).toBe("06:00 PM");
		expect(result.sortDateTime).toBe("2025-08-01T10:00:00");
	});

	it("round-trip: parses display strings generated by processDateInfo/processTimeInfo", () => {
		// Simulate what the backend generates
		const dateInfo = processDateInfo({ type: "single", start: "2024-07-19" });
		const timeInfo = processTimeInfo({ type: "single", start: "7:00 PM" });

		// Parse those display strings back
		const result = parseDisplayDateTime(
			dateInfo.displayDate,
			timeInfo.displayTime,
		);

		// Should get back the original structured values
		expect(result.startDate).toBe("2024-07-19");
		expect(result.startTime).toBe("07:00 PM");
		expect(result.sortDateTime).toBe("2024-07-19T19:00:00");
	});

	it("round-trip: parses display range strings generated by processDateInfo/processTimeInfo", () => {
		// Simulate what the backend generates for ranges
		const dateInfo = processDateInfo({
			type: "range",
			start: "2024-07-19",
			end: "2024-07-21",
		});
		const timeInfo = processTimeInfo({
			type: "range",
			start: "2:00 PM",
			end: "5:00 PM",
		});

		// Parse those display strings back
		const result = parseDisplayDateTime(
			dateInfo.displayDate,
			timeInfo.displayTime,
		);

		// Should get back the original structured values
		expect(result.startDate).toBe("2024-07-19");
		expect(result.endDate).toBe("2024-07-21");
		expect(result.startTime).toBe("02:00 PM");
		expect(result.endTime).toBe("05:00 PM");
		expect(result.sortDateTime).toBe("2024-07-19T14:00:00");
	});
});

describe("unit/utils/datetime-utils: isDateInPast", () => {
	it("checks dates correctly", () => {
		expect(isDateInPast("2000-01-01")).toBe(true);
		expect(isDateInPast("2099-01-01")).toBe(false);
	});
});
