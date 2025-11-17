import { beforeEach, describe, expect, it } from "vitest";
import { EventParserService } from "../src/services/ai";
import type { AiClient } from "../src/services/ai-client";

// Minimal KV mock (in‑memory no-op)
const mockKV = {
	get: async () => null,
	put: async () => {},
	delete: async () => {},
	list: async () => ({ keys: [], list_complete: true, cursor: "" }),
};

describe("EventParserService", () => {
	let service: EventParserService;

	// Setup a dummy service instance before each test
	beforeEach(() => {
		// Mock dependencies for the constructor, as they are not relevant for getFallback
		const mockAiClient = {} as AiClient;
		const mockKvNamespace = mockKV as any;

		service = new EventParserService(
			"groq",
			mockAiClient,
			mockAiClient,
			mockKvNamespace,
			15000,
			"test-model",
			"test-vision-model",
			3,
		);
	});
	describe("parseResponse", () => {
		it("falls back gracefully on malformed JSON", () => {
			const result = service.parseResponse(
				'{"title": "Broken", "date": ',
				undefined,
				"https://example.com/original/page",
			);
			expect(result.title).toBe("Unable to parse event");
			expect(result.sortDateTime).toBe("9999-12-31T23:59:59");
			// image should be undefined (not null)
			expect(result.image).toBeUndefined();
		});

		it("parses single date + single time", () => {
			const json = JSON.stringify({
				title: "Sample Event",
				date: { type: "single", start: "2025-07-04" },
				time: { type: "single", start: "9:15 AM" },
				location: "Liberty Plaza",
				is_physical_location: true,
				description: "Independence celebration",
				price: "Free",
				organizer: "City Org",
			});

			const result = service.parseResponse(
				json,
				undefined,
				"https://host.test/x",
			);
			expect(result.title).toBe("Sample Event");
			expect(result.date).toBe("Fri, Jul 4, 2025");
			expect(result.time).toBe("09:15 AM");
			expect(result.startDate).toBe("2025-07-04");
			expect(result.startTime).toBe("09:15 AM");
			expect(result.mapLink).toContain("https://www.google.com/maps/search");
		});

		it("parses date + time range", () => {
			const json = JSON.stringify({
				title: "Hackathon",
				date: { type: "range", start: "2025-03-01", end: "2025-03-02" },
				time: { type: "range", start: "10:00 AM", end: "6:30 PM" },
				location: "Innovation Hub",
				is_physical_location: true,
			});

			const result = service.parseResponse(
				json,
				undefined,
				"https://events.dev/2025/hackathon",
			);
			expect(result.date).toBe("Sat, Mar 1, 2025 - Sun, Mar 2, 2025");
			expect(result.time).toBe("10:00 AM - 06:30 PM");
			expect(result.startDate).toBe("2025-03-01");
			expect(result.endDate).toBe("2025-03-02");
			expect(result.startTime).toBe("10:00 AM");
			expect(result.endTime).toBe("06:30 PM");
		});

		it("resolves relative image path against source URL", () => {
			const json = JSON.stringify({
				title: "Gallery Opening",
				date: { type: "single", start: "2025-09-10" },
				time: { type: "single", start: "7:00 PM" },
				location: "Art Space",
				is_physical_location: true,
				image: "/assets/posters/opening.png",
			});

			const result = service.parseResponse(
				json,
				undefined,
				"https://art.example.com/events/opening-night",
			);
			expect(result.image).toBe(
				"https://art.example.com/assets/posters/opening.png",
			);
		});

		it("prioritizes extractedImage argument over inline JSON image", () => {
			const json = JSON.stringify({
				title: "Music Night",
				date: { type: "single", start: "2025-11-20" },
				time: { type: "single", start: "8:00 PM" },
				location: "Club Room",
				is_physical_location: true,
				image: "https://example.com/inline.jpg",
			});

			const extracted = "https://cdn.corp.net/override/banner.png";
			const result = service.parseResponse(
				json,
				extracted,
				"https://example.com/music/night",
			);
			expect(result.image).toBe(extracted);
		});

		it("extracts first media image when no explicit image field present", () => {
			const json = JSON.stringify({
				title: "Media Driven Event",
				date: { type: "single", start: "2025-05-05" },
				time: { type: "single", start: "5:00 PM" },
				location: "Hall A",
				is_physical_location: true,
				media: [
					{ type: "image", url: "https://cdn.site.com/a.png" },
					{ type: "image", url: "https://cdn.site.com/b.png" },
				],
			});
			const result = service.parseResponse(
				json,
				undefined,
				"https://host/anything",
			);
			expect(result.image).toBe("https://cdn.site.com/a.png");
		});
	});

	describe("getFallback", () => {
		it("should return the default fallback object when no arguments are provided", () => {
			// Accessing the private method for testing purposes
			const fallback = (service as any).getFallback();

			expect(fallback).toBeDefined();
			expect(fallback.title).toBe("Unable to parse event");
			expect(fallback.description).toBe("No description available.");
			expect(fallback.date).toBe("Date TBD");
			expect(fallback.sortDateTime).toBe("9999-12-31T23:59:59");
			expect(fallback.image).toBeUndefined();
		});

		it("should merge the provided data with the default fallback object", () => {
			const imageUrl = "https://example.com/event.jpg";
			const fallbackData = { image: imageUrl, title: "Custom Title" };

			const fallback = (service as any).getFallback(fallbackData);

			// Check that the custom title overrides the default
			expect(fallback.title).toBe("Custom Title");
			// Check that the image URL is included
			expect(fallback.image).toBe(imageUrl);
			// Check that a default property is still present
			expect(fallback.description).toBe("No description available.");
		});

		it("should handle an empty object as an argument without errors", () => {
			const fallback = (service as any).getFallback({});

			expect(fallback).toBeDefined();
			expect(fallback.title).toBe("Unable to parse event");
			expect(fallback.description).toBe("No description available.");
		});
	});
});
