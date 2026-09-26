import { describe, expect, it } from "vitest";
import { parseIsoDateTime } from "../common/utils/datetime";
import { resolveTimezone } from "../src/utils/datetime-server";

describe("common/utils/datetime: parseIsoDateTime", () => {
	it("returns nothing for empty input", () => {
		expect(parseIsoDateTime(undefined)).toEqual({});
		expect(parseIsoDateTime("")).toEqual({});
	});

	it("rejects year-month-only dates instead of storing a bogus date", () => {
		// Real JSON-LD value seen on tokyocheapo.com
		expect(parseIsoDateTime("2026-12")).toEqual({});
	});

	it("parses date-only values with no timezone", () => {
		expect(parseIsoDateTime("2026-12-25")).toEqual({ date: "2026-12-25" });
	});

	it("parses full ISO datetimes and preserves the offset", () => {
		expect(parseIsoDateTime("2026-10-22T19:00:00-07:00")).toEqual({
			date: "2026-10-22",
			time: "19:00",
			timezone: "-07:00",
		});
		expect(parseIsoDateTime("2026-01-27T10:00:00+07:00")).toEqual({
			date: "2026-01-27",
			time: "10:00",
			timezone: "+07:00",
		});
	});

	it("parses space-separated datetime with a spaced offset", () => {
		// Real JSON-LD value seen on eastbaydsa.org
		expect(parseIsoDateTime("2026-09-22 18:30:00 -0700")).toEqual({
			date: "2026-09-22",
			time: "18:30",
			timezone: "-07:00",
		});
	});

	it("normalizes Z and fractional seconds", () => {
		expect(parseIsoDateTime("2026-05-07T09:30:00.000Z")).toEqual({
			date: "2026-05-07",
			time: "09:30",
			timezone: "+00:00",
		});
	});

	it("rejects impossible calendar dates", () => {
		expect(parseIsoDateTime("2026-02-30")).toEqual({});
		expect(parseIsoDateTime("2026-13-01")).toEqual({});
	});

	it("accepts a real leap day", () => {
		expect(parseIsoDateTime("2024-02-29")).toEqual({ date: "2024-02-29" });
	});

	it("trims surrounding whitespace", () => {
		expect(parseIsoDateTime("  2026-12-25  ")).toEqual({ date: "2026-12-25" });
	});
});

describe("src/utils/datetime-server: resolveTimezone offsets", () => {
	it("maps whole-hour UTC offsets to fixed Etc/GMT zones (signs inverted)", () => {
		expect(resolveTimezone("-07:00")).toBe("Etc/GMT+7");
		expect(resolveTimezone("+09:00")).toBe("Etc/GMT-9");
		expect(resolveTimezone("+00:00")).toBe("UTC");
	});

	it("falls back to UTC for half-hour offsets and unknown zones", () => {
		expect(resolveTimezone("+05:30")).toBe("UTC");
		expect(resolveTimezone("Definitely/Not_Real")).toBe("UTC");
	});
});
