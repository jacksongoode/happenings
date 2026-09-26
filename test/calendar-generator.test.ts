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

	it("should accept 24-hour times with a timezone (Peatix/Eventbrite format)", () => {
		// Peatix/Eventbrite/RA emit HH:mm via .slice(11, 16). 12h-only format threw.
		const entries: LinkEntry[] = [
			{
				id: "peatix-1",
				url: "https://peatix.com/event/1234",
				details: {
					title: "Peatix Event",
					startDate: "2026-08-15",
					endDate: "2026-08-15",
					startTime: "19:30",
					endTime: "21:30",
					timezone: "Asia/Tokyo",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART:20260815T103000Z");
		expect(ics).toContain("DTEND:20260815T123000Z");
	});

	it("should map common timezone abbreviations to IANA names", () => {
		// AI parsers can emit "PDT" etc.; dayjs.tz rejects abbreviations.
		const entries: LinkEntry[] = [
			{
				id: "pdt-event",
				url: "https://example.com/pdt",
				details: {
					title: "PDT Event",
					startDate: "2026-08-15",
					startTime: "19:30",
					endTime: "21:30",
					timezone: "PDT",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART:20260816T023000Z");
		expect(ics).toContain("DTEND:20260816T043000Z");
	});

	it("should fall back to UTC for unknown timezone strings", () => {
		const entries: LinkEntry[] = [
			{
				id: "bad-tz",
				url: "https://example.com/bad-tz",
				details: {
					title: "Bad TZ Event",
					startDate: "2026-08-15",
					startTime: "19:30",
					endTime: "21:30",
					timezone: "Definitely/Not_Real",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART:20260815T193000Z");
		expect(ics).toContain("DTEND:20260815T213000Z");
	});

	it("should convert fixed UTC offsets (JSON-LD) to the correct instant", () => {
		// 19:00 at -07:00 is 02:00 UTC the next day.
		const entries: LinkEntry[] = [
			{
				id: "offset-event",
				url: "https://example.com/offset",
				details: {
					title: "Offset Event",
					startDate: "2026-10-22",
					startTime: "19:00",
					timezone: "-07:00",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART:20261023T020000Z");
		expect(ics).toContain("DTEND:20261023T030000Z");
	});

	it("should pass through IANA names that aren't abbreviations", () => {
		// timezone-soft is abbreviation-focused; longer IANA paths use the Intl fallback.
		const entries: LinkEntry[] = [
			{
				id: "argentina",
				url: "https://example.com/ar",
				details: {
					title: "Argentina Event",
					startDate: "2026-08-15",
					startTime: "19:30",
					timezone: "America/Argentina/Buenos_Aires",
				},
			},
		];

		const ics = generateICS(entries);
		expect(ics).toContain("DTSTART:20260815T223000Z");
	});
});
