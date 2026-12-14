import { afterEach, describe, expect, it, vi } from "vitest";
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
			xig_polaris_media: {
				caption: { text: "Great show tonight! #Music #Live @venue @Host" },
				accessibility_caption: "A crowded stage with lights.",
				image_versions2: {
					candidates: [{ url: "https://cdn.example.com/post/abc123.jpg" }],
				},
				user: { username: "artist_official" },
			},
		};

		const details = parser.parseContent(jsonData);
		expect(details).toBeTruthy();
		if (!details) return;

		expect(details.title).toBe("Instagram Post");
		expect(details.description).toContain("Great show tonight!");
		expect(details.accessibility_caption).toBe("A crowded stage with lights.");
		expect(details.image).toBe("https://cdn.example.com/post/abc123.jpg");
		expect(details.hashtags).toEqual(["Music", "Live"]);
		expect(details.mentions).toEqual(["venue", "Host"]);
		expect(details.user?.username).toBe("artist_official");
	});

	it("falls back to accessibility caption if post_caption missing", () => {
		const jsonData = {
			xig_polaris_media: {
				accessibility_caption: "Alt text wins if caption absent.",
				image_versions2: {
					candidates: [{ url: "https://cdn.example.com/post/img.png" }],
				},
				user: { username: "user_handle" },
			},
		};

		const details = parser.parseContent(jsonData);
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
			xig_polaris_media: {
				caption: { text: "Caption #one @u1" },
				image_versions2: {
					candidates: [{ url: "https://cdn.example.com/a.jpg" }],
				},
				user: { username: "primary_user" },
			},
			// Fallback data if not in the primary blob
			og_data: {
				site_name: "og_site",
			},
			owner: { username: "owner_user" },
		};

		const details = parser.parseContent(jsonData);
		expect(details).toBeTruthy();
		if (!details) return;
		// The new findValueByKey will find the first 'user' object and extract its username.
		expect(details.user?.username).toBe("primary_user");
	});

	it("uses the posting account's profile picture as the icon", () => {
		const jsonData = {
			xig_polaris_media: {
				user: {
					username: "artist",
					profile_pic_url: "https://cdn.example.com/pfp.jpg",
				},
			},
		};

		expect(parser.parseContent(jsonData)?.icon).toBe(
			"https://cdn.example.com/pfp.jpg",
		);
	});

	it("extracts location and timestamp if available", () => {
		const jsonData = {
			taken_at_timestamp: 1736726400, // Jan 13, 2025
			location: {
				name: "Venue Name",
				address: "123 Street St",
				city: "Cityville",
			},
			image_versions2: {
				candidates: [{ url: "https://cdn.example.com/a.jpg" }],
			},
			caption: { text: "Caption here" },
		};

		const details = parser.parseContent(jsonData);
		expect(details?.location_title).toBe("Venue Name");
		expect(details?.location).toBe("123 Street St, Cityville");
		expect(details?.startDate).toBe("2025-01-13");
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

		const details = parser.parseContent(html);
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

		const details = parser.parseContent(html);
		expect(details).toBeTruthy();
		if (!details) return;
		expect(details.image).toBe("https://cdn.example.com/no-caption.jpg");
		expect(details.description).toBe(""); // falls back to empty if nothing found
		expect(details.accessibility_caption).toBe("");
		expect(details.hashtags).toEqual([]);
		expect(details.mentions).toEqual([]);
	});

	it("extracts the account's profile picture from escaped HTML JSON", () => {
		const html = `<script type="application/json">{"user":{"profile_pic_url":"https:\\/\\/cdn.example.com\\/pfp.jpg"}}</script>`;

		expect(parser.parseContent(html)?.icon).toBe(
			"https://cdn.example.com/pfp.jpg",
		);
	});
});

describe("unit/services/instagram-parser: edge patterns", () => {
	const parser = new InstagramParser();

	it("handles complex hashtag/mention patterns (underscores, digits)", () => {
		const jsonData = {
			caption: { text: "Testing #Tag_One #tag2 @user_1 @User2" },
			og_data: { image: "https://cdn.example.com/complex.jpg" },
		};

		const details = parser.parseContent(jsonData);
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
		const details = parser.parseContent(jsonData);
		expect(details).toBeTruthy();
		if (!details) return;
		expect(details.description).toBe("");
		expect(details.hashtags).toEqual([]);
		expect(details.mentions).toEqual([]);
	});
});

describe("unit/services/instagram-parser: fetchContent", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("relays the logged-out shell Workers egress is sometimes served", async () => {
		const post = '<meta property="og:description" content="Show on Friday" />';
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async (url: string) =>
					new Response(
						String(url).includes("scrapingant") ? post : "<html>login</html>",
					),
			),
		);
		const { content } = await new InstagramParser().fetchContent(
			"https://instagram.com/reel/ABC",
			"key",
		);
		expect(new InstagramParser().parseContent(content).description).toBe(
			"Show on Friday",
		);
	});
});
