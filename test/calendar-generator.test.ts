import { describe, expect, it } from "vitest";
import { EVENT_CONSTANTS } from "../common/constants";
import type { LinkEntry } from "../common/types";
import { generateICS } from "../src/api/routes/calendar";

describe("Calendar Generator (ICS)", () => {
	it("should filter out TBD events to avoid Year 10000 bug", () => {
		const entries: LinkEntry[] = [
			{
				id: "valid-1",
				url: "https://example.com/1",
				details: {
					title: "Valid Event",
					startDate: "2026-01-01",
					startTime: "10:00 AM",
				},
			},
			{
				id: "invalid-tbd",
				url: "https://example.com/2",
				details: {
					title: "TBD Event",
					startDate: EVENT_CONSTANTS.SQL_FALLBACK_DATE,
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("SUMMARY:Valid Event");
		expect(ics).not.toContain("SUMMARY:TBD Event");
		// Ensure no 10000 year exists
		expect(ics).not.toContain("100000101");
	});

	it("should correct end times that are before start times", () => {
		const entries: LinkEntry[] = [
			{
				id: "broken-end",
				url: "https://example.com/3",
				details: {
					title: "Broken End",
					startDate: "2026-01-01",
					startTime: "10:00 AM",
					endTime: "09:00 AM", // Before start
				},
			},
		];

		const ics = generateICS(entries);
		// Start: 2026-01-01 10:00 AM in UTC is 20260101T100000 (if no timezone specified, defaults to UTC in our generator logic)
		// Actually, our generator uses .tz(..., eventTimezone) where eventTimezone defaults to UTC.
		// So 10:00 AM UTC -> 20260101T100000Z
		// Correction adds 1 hour -> 20260101T110000Z
		expect(ics).toContain("DTSTART:20260101T100000Z");
		expect(ics).toContain("DTEND:20260101T110000Z");
	});

	it("should handle all-day events correctly with start+1day", () => {
		const entries: LinkEntry[] = [
			{
				id: "all-day",
				url: "https://example.com/4",
				details: {
					title: "All Day",
					startDate: "2026-05-20",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART;VALUE=DATE:20260520");
		expect(ics).toContain("DTEND;VALUE=DATE:20260521");
	});

	it("should default to 1 hour duration if end time is missing", () => {
		const entries: LinkEntry[] = [
			{
				id: "missing-end",
				url: "https://example.com/5",
				details: {
					title: "Missing End",
					startDate: "2026-12-25",
					startTime: "06:00 PM",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART:20261225T180000Z");
		expect(ics).toContain("DTEND:20261225T190000Z");
	});

	it("should use the provided timezone for non-all-day events", () => {
		const entries: LinkEntry[] = [
			{
				id: "tz-event",
				url: "https://example.com/6",
				details: {
					title: "Tokyo Event",
					startDate: "2026-01-01",
					startTime: "09:00 AM",
					timezone: "Asia/Tokyo",
				},
			},
		];

		const ics = generateICS(entries);
		// 9:00 AM Tokyo (GMT+9) is 00:00 AM UTC
		expect(ics).toContain("DTSTART:20260101T000000Z");
		expect(ics).toContain("DTEND:20260101T010000Z");
	});
});
