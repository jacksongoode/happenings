import { describe, it, expect } from "vitest";
import { InstagramParser } from "../src/services/parsers/instagram";

/**
 * These tests exercise the public parseContent() method of InstagramParser.
 * We DO NOT hit the network; we simulate the already-fetched content in either
 * structured JSON shape (the "json" branch) or raw HTML (the "html" branch).
 *
 * Goals:
 * - Ensure captions, accessibility captions, image URLs, hashtags, mentions, and user fields
 *   are derived correctly across both parsing paths.
 * - Guard against regressions in the consolidated extraction logic.
 */

describe("unit/services/instagram-parser: parseContent (JSON path)", () => {
	const parser = new InstagramParser();

	it("extracts caption, accessibility caption, image, hashtags, mentions, and user", () => {
		const jsonData = {
			post_caption: "Great show tonight! #Music #Live @venue @Host",
			direct_accessibility_caption: "A crowded stage with lights.",
			og_data: {
				image: "https://cdn.example.com/post/abc123.jpg",
				description: "Fallback OG Description",
				site_name: "artist_official",
			},
			user: { username: "artist_official" },
		};

		const details = parser.parseContent(jsonData, "json");
		expect(details).toBeTruthy();
		if (!details) return;

		expect(details.title).toBe("Instagram Post");
		expect(details.description).toContain("Great show tonight!");
		expect(details.accessibility_caption).toBe(
			"A crowded stage with lights.",
		);
		expect(details.image).toBe("https://cdn.example.com/post/abc123.jpg");
		expect(details.hashtags).toEqual(["Music", "Live"]);
		expect(details.mentions).toEqual(["venue", "Host"]);
		expect(details.user?.username).toBe("artist_official");
	});

	it("falls back to accessibility caption if post_caption missing", () => {
		const jsonData = {
			direct_accessibility_caption: "Alt text wins if caption absent.",
			og_data: {
				image: "https://cdn.example.com/post/img.png",
				site_name: "user_handle",
			},
		};

		const details = parser.parseContent(jsonData, "json");
		expect(details).toBeTruthy();
		if (!details) return;
		expect(details.description).toBe("Alt text wins if caption absent.");
		expect(details.accessibility_caption).toBe(
			"Alt text wins if caption absent.",
		);
		expect(details.hashtags).toEqual([]);
		expect(details.mentions).toEqual([]);
		expect(details.user?.username).toBe("user_handle");
	});

	it("derives username from nested user.owner/og fallback precedence", () => {
		const jsonData = {
			post_caption: "Caption #one @u1",
			og_data: {
				image: "https://cdn.example.com/a.jpg",
				site_name: "og_site",
			},
			// Provide multiple possible fields to ensure priority ordering
			user: { username: "primary_user" },
			owner: { username: "owner_user" },
		};

		const details = parser.parseContent(jsonData, "json");
		expect(details).toBeTruthy();
		if (!details) return;
		// In current implementation, user?.username is derived from:
		// og_data.site_name || findInObject(...) || owner?.username || user?.username
		// (See parseJson logic; adjust expectation if implementation priority changes.)
		expect(details.user?.username).toBe("og_site");
	});
});

describe("unit/services/instagram-parser: parseContent (HTML path)", () => {
	const parser = new InstagramParser();

	it("extracts meta og:image, caption text, accessibility caption, hashtags, and mentions", () => {
		const html = `
      <html>
        <head>
          <meta property="og:image" content="https://cdn.example.com/fallback.jpg" />
        </head>
        <body>
          <!-- Simulated embedded JSON snippet -->
          "edge_media_to_caption":{"edges":[{"node":{"text":"Show night! #Party #Fun @someone @Another"}}]}
          "accessibility_caption":"A lively party scene under lights"
        </body>
      </html>
    `;

		const details = parser.parseContent(html, "html");
		expect(details).toBeTruthy();
		if (!details) return;
		expect(details.title).toBe("Instagram Post");
		expect(details.image).toBe("https://cdn.example.com/fallback.jpg");
		expect(details.description).toContain("Show night!");
		expect(details.accessibility_caption).toBe(
			"A lively party scene under lights",
		);
		expect(details.hashtags).toEqual(["Party", "Fun"]);
		expect(details.mentions).toEqual(["someone", "Another"]);
	});

	it("gracefully handles HTML without caption or accessibility text", () => {
		const html = `
      <html>
        <head>
          <meta property="og:image" content="https://cdn.example.com/no-caption.jpg" />
        </head>
        <body>
          <!-- No caption or accessibility strings present -->
        </body>
      </html>
    `;

		const details = parser.parseContent(html, "html");
		expect(details).toBeTruthy();
		if (!details) return;
		expect(details.image).toBe("https://cdn.example.com/no-caption.jpg");
		expect(details.description).toBe(""); // falls back to empty if nothing found
		expect(details.accessibility_caption).toBe("");
		expect(details.hashtags).toEqual([]);
		expect(details.mentions).toEqual([]);
	});
});

describe("unit/services/instagram-parser: edge patterns", () => {
	const parser = new InstagramParser();

	it("handles complex hashtag/mention patterns (underscores, digits)", () => {
		const jsonData = {
			post_caption: "Testing #Tag_One #tag2 @user_1 @User2",
			og_data: { image: "https://cdn.example.com/complex.jpg" },
		};

		const details = parser.parseContent(jsonData, "json");
		expect(details).toBeTruthy();
		if (!details) return;
		// Current regex (#\w+) will capture alphanumerics + underscore
		expect(details.hashtags).toEqual(["Tag_One", "tag2"]);
		expect(details.mentions).toEqual(["user_1", "User2"]);
	});

	it("ignores empty or whitespace-only captions", () => {
		const jsonData = {
			post_caption: "   ",
			direct_accessibility_caption: "  ",
			og_data: { image: "https://cdn.example.com/img.jpg" },
		};
		const details = parser.parseContent(jsonData, "json");
		expect(details).toBeTruthy();
		if (!details) return;
		expect(details.description).toBe("");
		expect(details.hashtags).toEqual([]);
		expect(details.mentions).toEqual([]);
	});
});