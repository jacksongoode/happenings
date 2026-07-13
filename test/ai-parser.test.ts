import { describe, expect, it } from "vitest";
import { EVENT_CONSTANTS } from "../common/constants";
import { parseAiResponse } from "../src/services/ai-parser";

describe("EventParserService", () => {
	describe("parseResponse", () => {
		it("repairs malformed JSON gracefully", () => {
			const result = parseAiResponse(
				'{"title": "Fixed", "date": ',
				undefined,
				"https://example.com/original/page",
			);
			expect(result.title).toBe("Fixed");
			expect(result.sortDateTime).toBe(EVENT_CONSTANTS.FALLBACK_DATE);
		});

		it("falls back gracefully on completely unrepairable JSON", () => {
			const result = parseAiResponse(
				"I am literally just garbage text, no JSON to be found here!",
				undefined,
				"https://example.com/original/page",
			);
			expect(result.title).toBe(EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE);
			expect(result.sortDateTime).toBe(EVENT_CONSTANTS.FALLBACK_DATE);
			// image should be undefined (not null)
			expect(result.image).toBeUndefined();
		});

		it("carries the extracted image into the fallback when JSON is unrepairable", () => {
			const result = parseAiResponse(
				"this is not json at all",
				"https://cdn.example.com/photo.jpg",
				"https://example.com/original/page",
			);
			expect(result.title).toBe(EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE);
			expect(result.image).toBe("https://cdn.example.com/photo.jpg");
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

			const result = parseAiResponse(json, undefined, "https://host.test/x");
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

			const result = parseAiResponse(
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

			const result = parseAiResponse(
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
			const result = parseAiResponse(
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
			const result = parseAiResponse(json, undefined, "https://host/anything");
			expect(result.image).toBe("https://cdn.site.com/a.png");
		});

		it("handles null date and time gracefully", () => {
			const json = JSON.stringify({
				title: "Undated Event",
				date: null,
				time: null,
				location: "Unknown",
				is_physical_location: false,
			});
			const result = parseAiResponse(json, undefined, "https://host/undated");
			expect(result.title).toBe("Undated Event");
			expect(result.date).toBe(EVENT_CONSTANTS.DATE_TBD);
			expect(result.time).toBe(EVENT_CONSTANTS.TIME_TBD);
			expect(result.startDate).toBeUndefined();
			expect(result.sortDateTime).toBe(EVENT_CONSTANTS.FALLBACK_DATE);
		});
	});

	describe("getFallback", () => {
		it("returns fallback with error when parsing fails", () => {
			// Passing empty JSON or invalid structure that causes parseResponse to fail/fallback
			const result = parseAiResponse("", undefined, "http://example.com");

			expect(result.title).toBe(EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE); // Check that the error property we added earlier is present
			// Note: The error message might vary based on how parseResponse handles empty input
			expect(result).toHaveProperty("description");
		});
	});
});
