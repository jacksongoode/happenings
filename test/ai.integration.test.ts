import { beforeAll, describe, expect, it } from "vitest";
import { EventParserService } from "../src/services/ai";

// Mock KVNamespace for testing
const mockKV = {
	get: async () => null,
	put: async () => {},
	delete: async () => {},
	list: async () => ({ keys: [], list_complete: true, cursor: "" }),
};

describe("integration/services/event-parser", () => {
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


});
