import { describe, expect, it } from "vitest";
import { EventParserService } from "../src/services/ai";

// Minimal KV mock sufficient for EventParserService construction
const mockKV = {
	get: async () => null,
	put: async () => {},
	delete: async () => {},
	list: async () => ({ keys: [], list_complete: true, cursor: "" }),
};

const newService = () =>
	new EventParserService("test-api-key", mockKV as any, 50000);

describe("unit/services/event-parser: resolveImageUrl integration via parseResponse", () => {
	it("ignores non-http protocols and returns undefined", () => {
		const svc = newService();
		const raw = JSON.stringify({
			title: "Bad Image",
			date: { type: "single", start: "2025-10-10" },
			time: { type: "single", start: "7:00 PM" },
			image: "ftp://example.com/file.png",
			location: "Place",
			is_physical_location: true,
		});
		const result = svc.parseResponse(
			raw,
			undefined,
			"https://example.com/base",
		);
		expect(result.image).toBeUndefined();
	});

	it("falls back to extracted image when JSON omits image", () => {
		const svc = newService();
		const raw = JSON.stringify({
			title: "No Inline Image",
			date: { type: "single", start: "2025-05-05" },
			time: { type: "single", start: "2:00 PM" },
			location: "Location",
			is_physical_location: true,
		});
		const fallback = "https://assets.example.com/fallback.png";
		const result = svc.parseResponse(
			raw,
			fallback,
			"https://host.example/path",
		);
		expect(result.image).toBe(fallback);
	});

	it("returns undefined when neither extracted nor inline image is usable", () => {
		const svc = newService();
		const raw = JSON.stringify({
			title: "No Image",
			date: { type: "single", start: "2025-06-06" },
			time: { type: "single", start: "8:00 PM" },
			image: "",
			location: "Venue",
			is_physical_location: true,
		});
		const result = svc.parseResponse(
			raw,
			undefined,
			"https://example.com/page",
		);
		expect(result.image).toBeUndefined();
	});
});
