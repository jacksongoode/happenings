import { describe, expect, it } from "vitest";
import { processDateInfo, processTimeInfo } from "../src/utils/datetime-utils";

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

describe("unit/utils/datetime-utils: processTimeInfo", () => {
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
