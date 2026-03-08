import { describe, expect, it } from "vitest";
import { ParserRegistry } from "../src/services/parsers";
import { InstagramParser } from "../src/services/parsers/instagram";
import { cleanHtmlForAi } from "../src/utils/text";
import { networkRequest } from "../src/utils/network";
import { determineReferer } from "../src/utils/url-server";

/**
 * INTEGRATION VALIDATION
 * This test fetches real URLs to ensure our "Stealth" fetching and "Surgical" cleaning
 * are working correctly. It prints the first 500 chars of cleaned content for human verification.
 */

const TEST_LINKS = [
	"https://clockshop.org/event/listening-by-moonrise-ivana-dama-and-ears-to-the-ground/",
	"https://www.eventbrite.com/e/wireless-global-congress-apac-january-27-2026-tickets-1713969973329?aff=ehometext",
	"https://tokyocheapo.com/events/shinjuku-childrens-festival/",
	"https://www.meetup.com/tokyo-expat-social-club/events/311989963/",
];

describe("Integration: Real-world Scraper Validation", () => {
	for (const url of TEST_LINKS) {
		it(`should successfully scrape: ${url}`, async () => {
			console.log(`\n--- Testing: ${url} ---`);

			const parser = ParserRegistry.getParser(url);
			let resultType: string | undefined;
			let isOk = false;
			let hasMinLength = false;
			let cleanedHasMinLength = false;
			let contentValid = false;
			let cleanedContent = "";

			if (parser instanceof InstagramParser) {
				const result = await parser.fetchContent(url);
				resultType = result.type;

				const details = parser.parseContent(result.content, result.type);
				const description = details?.description || "";
				const accessibility = details?.accessibility_caption || "";
				contentValid = !!(description || accessibility);
				cleanedContent = JSON.stringify(details, null, 2);
				console.log("Instagram Extraction Success!");
			} else {
				const response = await networkRequest(url);
				isOk = response.ok;

				const html = await response.text();
				hasMinLength = html.length > 100;

				cleanedContent = cleanHtmlForAi(html);
				cleanedHasMinLength = cleanedContent.length > 50;
				console.log("Generic Scrape & Clean Success!");
			}

			const success =
				parser instanceof InstagramParser
					? resultType !== undefined && contentValid
					: isOk && hasMinLength && cleanedHasMinLength;

			expect(success).toBe(true);

			// Print snippet for human verification
			console.log("Cleaned Snippet (First 300 chars):");
			console.log(`${cleanedContent.substring(0, 300).replace(/\n/g, " ")}...`);
		}, 30000);
	}
});
