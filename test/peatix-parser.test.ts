import { describe, expect, it } from "vitest";
import { PeatixParser } from "../src/services/parsers/peatix";

describe("unit/services/peatix-parser: parseContent", () => {
	const parser = new PeatixParser();

	it("extracts all fields from a full Peatix event", () => {
		const data = {
			json_data: {
				event: {
					name: "Craft x Tech Tokai Project 2026 Tokyo Exhibition",
					datetime: "2026-05-30 10:00:00",
					datetimeEnd: "2026-06-02 18:00:00",
					timezoneId: "Asia/Tokyo",
					venueName: "kudan house",
					venueAddress: "1-15-9 Kudan-kita, Chiyoda-ku, Tokyo",
					description:
						"<p>Advance tickets on sale</p><p>Craft x Tech collaboration</p>",
					coverUrl: "https://cdn.peatix.com/event/5015631/cover.jpeg",
					pod: { name: "Craft x Tech" },
					shortUrl: "https://craft-tech-tokai.peatix.com/",
				},
			},
		};

		const details = parser.parseContent(data);
		expect(details).toBeTruthy();
		if (!details) return;

		expect(details.title).toBe(
			"Craft x Tech Tokai Project 2026 Tokyo Exhibition",
		);
		expect(details.description).toBe(
			"Advance tickets on sale Craft x Tech collaboration",
		);
		expect(details.location_title).toBe("kudan house");
		expect(details.location).toBe(
			"kudan house, 1-15-9 Kudan-kita, Chiyoda-ku, Tokyo",
		);
		expect(details.organizer).toBe("Craft x Tech");
		expect(details.image).toBe(
			"https://cdn.peatix.com/event/5015631/cover.jpeg",
		);
		expect(details.startDate).toBe("2026-05-30");
		expect(details.endDate).toBe("2026-06-02");
		expect(details.startTime).toBe("10:00");
		expect(details.endTime).toBe("18:00");
		expect(details.timezone).toBe("Asia/Tokyo");
		expect(details.sortDateTime).toBe("2026-05-30T10:00:00");
		expect(details.isPhysicalLocation).toBe(true);
	});

	it("uses only venueName as location when address is missing", () => {
		const data = {
			json_data: {
				event: {
					name: "Online Workshop",
					datetime: "2026-06-15 14:00:00",
					venueName: "Zoom Room",
				},
			},
		};

		const details = parser.parseContent(data);
		expect(details?.location).toBe("Zoom Room");
		expect(details?.isPhysicalLocation).toBe(true);
	});

	it("handles single-day events with no end datetime", () => {
		const data = {
			json_data: {
				event: {
					name: "One Day Show",
					datetime: "2026-07-01 19:30:00",
					coverUrl: "https://cdn.peatix.com/img.jpg",
				},
			},
		};

		const details = parser.parseContent(data);
		expect(details?.title).toBe("One Day Show");
		expect(details?.startDate).toBe("2026-07-01");
		expect(details?.startTime).toBe("19:30");
		expect(details?.endDate).toBeUndefined();
		expect(details?.endTime).toBeUndefined();
		expect(details?.sortDateTime).toBe("2026-07-01T19:30:00");
		expect(details?.timezone).toBeUndefined();
		expect(details?.isPhysicalLocation).toBe(false);
	});

	it("returns null when event name is missing", () => {
		const data = { json_data: { event: { datetime: "2026-05-30 10:00:00" } } };
		expect(parser.parseContent(data)).toBeNull();
	});

	it("returns null for empty response", () => {
		expect(parser.parseContent({})).toBeNull();
		expect(parser.parseContent({ json_data: {} })).toBeNull();
	});

	it("strips HTML from description", () => {
		const data = {
			json_data: {
				event: {
					name: "Test",
					description: '<h2>Hello</h2><p>World <a href="x">link</a></p>',
				},
			},
		};

		const details = parser.parseContent(data);
		expect(details?.description).toBe("Hello World link");
	});

	it("handles undefined optional fields gracefully", () => {
		const data = {
			json_data: {
				event: { name: "Minimal Event" },
			},
		};

		const details = parser.parseContent(data);
		expect(details?.title).toBe("Minimal Event");
		expect(details?.description).toBeUndefined();
		expect(details?.location).toBeUndefined();
		expect(details?.organizer).toBeUndefined();
		expect(details?.image).toBeUndefined();
		expect(details?.startDate).toBeUndefined();
		expect(details?.startTime).toBeUndefined();
		expect(details?.endDate).toBeUndefined();
		expect(details?.endTime).toBeUndefined();
		expect(details?.timezone).toBeUndefined();
		expect(details?.sortDateTime).toBeUndefined();
		expect(details?.isPhysicalLocation).toBe(false);
	});
});
