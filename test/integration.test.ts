import { describe, expect, it } from "vitest";
import { ParserRegistry } from "../src/services/parsers";
import { cleanHtmlForAi } from "../src/utils/text";
import { networkRequest } from "../src/utils/network";

/**
 * INTEGRATION VALIDATION
 * Fetches real URLs to verify parser extraction against live pages.
 * Tests both specific parsers (JSON-LD/GraphQL) and generic fallback.
 */

const TEST_URLS = [
	// Specific parsers
	"https://www.eventbrite.com/e/wireless-global-congress-apac-january-27-2026-tickets-1713969973329?aff=ehometext",
	"https://lu.ma/write-only-code-summit",
	"https://www.meetup.com/tokyo-expat-social-club/events/311989963/",
	// Generic fallback (no parser match)
	"https://clockshop.org/event/listening-by-moonrise-ivana-dama-and-ears-to-the-ground/",
	"https://tokyocheapo.com/events/shinjuku-childrens-festival/",
];

describe("Integration: Real-world Parser Validation", () => {
	for (const url of TEST_URLS) {
		it(`should extract from: ${url}`, async () => {
			const parser = ParserRegistry.getParser(url);
			const response = await networkRequest(url);
			const html = await response.text();

			if (parser) {
				const details = parser.parseContent(html, "html", url);
				expect(details).toBeTruthy();
				expect(details?.title).toBeTruthy();
				console.log(`✓ ${url}`);
				console.log(`  title: ${details?.title}`);
				console.log(`  startDate: ${details?.startDate}`);
				console.log(
					`  location: ${details?.location_title || details?.location}`,
				);
			} else {
				const cleaned = cleanHtmlForAi(html);
				expect(response.ok).toBe(true);
				expect(html.length).toBeGreaterThan(100);
				expect(cleaned.length).toBeGreaterThan(50);
				console.log(`✓ ${url} (generic scrape)`);
			}
		}, 30000);
	}
});
