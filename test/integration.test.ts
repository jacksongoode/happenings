import { describe, expect, it } from "vitest";
import { ParserRegistry } from "../src/services/parsers";
import { InstagramParser } from "../src/services/parsers/instagram";
import { cleanHtmlForAi } from "../src/services/text-utils";
import { networkRequest } from "../src/utils/network-utils";

/**
 * INTEGRATION VALIDATION
 * This test fetches real URLs to ensure our "Stealth" fetching and "Surgical" cleaning
 * are working correctly. It prints the first 500 chars of cleaned content for human verification.
 */

const TEST_LINKS = [
	"https://clockshop.org/event/listening-by-moonrise-ivana-dama-and-ears-to-the-ground/",
	"https://www.eventbrite.com/e/wireless-global-congress-apac-january-27-29-2026-tickets-1713969973329?aff=ehometext",
	"https://tokyocheapo.com/events/shinjuku-childrens-festival/",
	"https://www.meetup.com/tokyo-expat-social-club/events/311989963/",
	"https://www.instagram.com/p/DSYcqZEEnwh/",
	"https://www.instagram.com/p/DR48hPUDx9T/",
];

describe("Integration: Real-world Scraper Validation", () => {
	for (const url of TEST_LINKS) {
		it(`should successfully scrape and clean: ${url}`, async () => {
			console.log(`\n--- Testing: ${url} ---`);

			const parser = ParserRegistry.getParser(url);
			let cleanedContent = "";

			if (parser instanceof InstagramParser) {
				const result = await parser.fetchContent(url);
				expect(result.type).toBeDefined();

				const details = parser.parseContent(result.content, result.type);
				cleanedContent = JSON.stringify(details, null, 2);

				expect(
					details.description || details.accessibility_caption,
				).toBeTruthy();

				console.log("Instagram Extraction Success!");
			} else {
				const response = await networkRequest(url);

				expect(response.ok).toBe(true);

				const html = await response.text();
				expect(html.length).toBeGreaterThan(100);

				cleanedContent = cleanHtmlForAi(html);
				expect(cleanedContent.length).toBeGreaterThan(50);
				console.log("Generic Scrape & Clean Success!");
			}

			// Print snippet for human verification
			console.log("Cleaned Snippet (First 300 chars):");
			console.log(cleanedContent.substring(0, 300).replace(/\n/g, " ") + "...");
		}, 30000); // 30s timeout for real network calls
	}
});
