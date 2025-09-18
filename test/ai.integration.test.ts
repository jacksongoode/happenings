import { beforeAll, describe, expect, it } from "vitest";
import { EventParserService } from "../src/services/ai";

// Mock KVNamespace for testing
const mockKV = {
	get: async () => null,
	put: async () => {},
	delete: async () => {},
	list: async () => ({ keys: [], list_complete: true, cursor: "" }),
};

describe("EventParserService", () => {
	let service: EventParserService;

	beforeAll(() => {
		service = new EventParserService("test-api-key", mockKV as any);
	});

	describe("metascraper integration", () => {
		it("should extract metadata correctly from HTML", async () => {
			const htmlContent = `
                <html lang="en">
                    <head>
                        <title>Listening by Moonrise; Wadood and The Dude with the Oud - Clockshop</title>
                        <meta name="description" content="Listening by Moonrise features performances to offer listeners moments of reflection, connection, and joy within a community-centered green space." />
                        <meta property="og:image" content="https://clockshop.org/wp-content/uploads/2025/07/LBM-August-Event-1-scaled.png" />
                    </head>
                    <body></body>
                </html>
            `;
			const url =
				"https://clockshop.org/event/listening-by-moonrise-wadood-and-the-dude-with-the-oud/";
			const scraper = service.getScraper();
			const metadata = await scraper({ url, html: htmlContent });

			expect(metadata.title).toBe(
				"Listening by Moonrise; Wadood and The Dude with the Oud - Clockshop",
			);
			expect(metadata.description).toBe(
				"Listening by Moonrise features performances to offer listeners moments of reflection, connection, and joy within a community-centered green space.",
			);
			expect(metadata.image).toBe(
				"https://clockshop.org/wp-content/uploads/2025/07/LBM-August-Event-1-scaled.png",
			);
		});
	});

	describe("AI response parsing", () => {
		it("should parse a single date and time correctly", () => {
			const aiResponse = {
				title: "Test Event",
				date: {
					type: "single",
					start: "2025-12-25",
				},
				time: {
					type: "single",
					start: "7:30 PM",
				},
				location: "Test Location",
				is_physical_location: true,
				description: "Test Description",
				price: "Free",
				organizer: "Test Organizer",
			};

			const result = service.parseResponse(
				JSON.stringify(aiResponse),
				undefined,
				"http://example.com",
			);

			expect(result.title).toBe("Test Event");
			expect(result.date).toBe("Thu, Dec 25, 2025");
			expect(result.time).toBe("07:30 PM");
			expect(result.startDate).toBe("2025-12-25");
			expect(result.startTime).toBe("07:30 PM");
		});

		it("should parse a date range correctly", () => {
			const aiResponse = {
				title: "Test Event",
				date: {
					type: "range",
					start: "2025-12-25",
					end: "2025-12-26",
				},
				time: {
					type: "single",
					start: "7:30 PM",
				},
				location: "Test Location",
				is_physical_location: true,
				description: "Test Description",
				price: "Free",
				organizer: "Test Organizer",
			};

			const result = service.parseResponse(
				JSON.stringify(aiResponse),
				undefined,
				"http://example.com",
			);

			expect(result.date).toBe("Thu, Dec 25, 2025 - Fri, Dec 26, 2025");
			expect(result.startDate).toBe("2025-12-25");
			expect(result.endDate).toBe("2025-12-26");
		});

		it("should parse real event data correctly", () => {
			const aiResponse = {
				title: "Listening by Moonrise; Wadood and The Dude with the Oud",
				date: {
					type: "single",
					start: "2025-08-09",
				},
				time: {
					type: "range",
					start: "5:00 PM",
					end: "7:00 PM",
				},
				location: "Los Angeles State Historic Park",
				is_physical_location: true,
				description:
					"Listening by Moonrise features performances to offer listeners moments of reflection, connection, and joy within a community-centered green space.",
				price: "Free",
				organizer: "Clockshop",
			};

			const result = service.parseResponse(
				JSON.stringify(aiResponse),
				"https://clockshop.org/wp-content/uploads/2025/07/LBM-August-Event-1-scaled.png",
				"https://clockshop.org/event/listening-by-moonrise-wadood-and-the-dude-with-the-oud/",
			);

			expect(result.title).toBe(
				"Listening by Moonrise; Wadood and The Dude with the Oud",
			);
			expect(result.date).toBe("Sat, Aug 9, 2025");
			expect(result.time).toBe("05:00 PM - 07:00 PM");
			expect(result.startDate).toBe("2025-08-09");
			expect(result.startTime).toBe("05:00 PM");
			expect(result.endTime).toBe("07:00 PM");
		});
	});
});
