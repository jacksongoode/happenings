import { describe, expect, it } from "vitest";
import { RaParser } from "../src/services/parsers/ra";

/**
 * Unit tests for RaParser.parseContent.
 * No network calls — we feed raw GraphQL-shaped JSON into parseContent.
 */

describe("unit/services/ra-parser: parseContent", () => {
	const parser = new RaParser();

	it("extracts title, description, venue, date, and time from a full RA event", () => {
		const data = {
			id: "2411265",
			title: "余光 - yokō",
			date: "2026-05-31T00:00:00.000",
			startTime: "2026-05-31T15:00:00.000",
			endTime: "2026-05-31T20:00:00.000",
			content: "Ambient music event at Nansenji Temple. Tickets via Zaiko.",
			venue: {
				id: "290615",
				name: "Nansenji Temple 南泉寺",
				address: "3 Chome-8-3 Nishi-Nippori, Arakawa City, Tokyo",
			},
			images: [
				{
					id: "2525114",
					filename:
						"https://images.ra.co/7923d32fb3fbc98d570f73754350a8edc0c27a80.jpg",
				},
				{
					id: "2542946",
					filename:
						"https://images.ra.co/6ad692fdc79917461bc8bff47a158a374c47cacc.jpg",
				},
			],
		};

		const details = parser.parseContent(data, "json");
		expect(details).toBeTruthy();
		if (!details) return;

		expect(details.title).toBe("余光 - yokō");
		expect(details.description).toContain("Ambient music event");
		expect(details.image).toBe(
			"https://images.ra.co/7923d32fb3fbc98d570f73754350a8edc0c27a80.jpg",
		);
		expect(details.location_title).toBe("Nansenji Temple 南泉寺");
		expect(details.location).toBe(
			"3 Chome-8-3 Nishi-Nippori, Arakawa City, Tokyo",
		);
		expect(details.startDate).toBe("2026-05-31");
		expect(details.startTime).toBe("15:00");
		expect(details.endTime).toBe("20:00");
		expect(details.time).toBe("15:00 - 20:00");
		expect(details.sortDateTime).toBe("2026-05-31T15:00:00.000");
		expect(details.isPhysicalLocation).toBe(true);
	});

	it("falls back to venue name when address is missing", () => {
		const data = {
			title: "Warehouse Rave",
			date: "2025-12-01T00:00:00.000",
			startTime: "2025-12-01T22:00:00.000",
			venue: { id: "1", name: "Secret Warehouse", address: null },
		};

		const details = parser.parseContent(data, "json");
		expect(details?.location).toBe("Secret Warehouse");
		expect(details?.isPhysicalLocation).toBe(true);
	});

	it("handles events with no startTime / endTime gracefully", () => {
		const data = {
			title: "TBA Event",
			date: "2025-01-15T00:00:00.000",
			content: "Details coming soon.",
			venue: null,
		};

		const details = parser.parseContent(data, "json");
		expect(details?.startTime).toBeUndefined();
		expect(details?.endTime).toBeUndefined();
		expect(details?.time).toBeUndefined();
		expect(details?.isPhysicalLocation).toBe(false);
	});

	it("falls back to Untitled Event when title is missing", () => {
		const data = { date: "2025-06-01T00:00:00.000" };
		expect(parser.parseContent(data, "json")?.title).toBe("Untitled Event");
	});

	it("leaves image undefined when images array is missing", () => {
		const data = { title: "No Flyer", date: "2025-06-01T00:00:00.000" };
		expect(parser.parseContent(data, "json")?.image).toBeUndefined();
	});

	it("leaves image undefined when images array is empty", () => {
		const data = {
			title: "No Flyer",
			date: "2025-06-01T00:00:00.000",
			images: [],
		};
		expect(parser.parseContent(data, "json")?.image).toBeUndefined();
	});
});

describe("unit/services/ra-parser: extractEventId", () => {
	const parser = new RaParser();

	it("parses /events/ and /event/ URLs", () => {
		// Access private method via any cast for unit testing
		const extract = (parser as any).extractEventId.bind(parser);
		expect(extract("https://ra.co/events/2411265")).toBe("2411265");
		expect(extract("https://ra.co/event/123")).toBe("123");
		expect(extract("https://ra.co/events/2411265?foo=bar")).toBe("2411265");
		expect(extract("https://instagram.com/p/abc")).toBeNull();
	});
});
