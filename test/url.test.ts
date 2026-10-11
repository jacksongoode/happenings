import { describe, expect, it } from "vitest";
import {
	normalizeEventUrl,
	isValidUrl,
	getDomain,
	compareUrls,
} from "../common/utils/url";
import { normalizeEventUrlFull } from "../src/utils/url-server";

describe("common/utils/url: normalizeEventUrl (light)", () => {
	it("strips www and ensures https", () => {
		expect(normalizeEventUrl("http://www.google.com")).toBe(
			"https://google.com/",
		);
	});

	it("removes common tracking parameters", () => {
		expect(
			normalizeEventUrl(
				"https://example.com?utm_source=test&fbclid=123&dclid=1&ref=x&keep=me",
			),
		).toBe("https://example.com/?keep=me");
	});
});

describe("src/utils/url-server: normalizeEventUrlFull", () => {
	it("performs heavy normalization", () => {
		// Just verify it doesn't crash and does basic normalization
		expect(normalizeEventUrlFull("http://www.GOOGLE.com/path/")).toBe(
			"https://google.com/path",
		);
	});
});

describe("common/utils/url: isValidUrl", () => {
	it("validates correct URLs", () => {
		expect(isValidUrl("https://google.com")).toBe(true);
		expect(isValidUrl("http://localhost:8787")).toBe(true);
	});

	it("rejects invalid URLs", () => {
		expect(isValidUrl("not-a-url")).toBe(false);
	});
});

describe("common/utils/url: getDomain", () => {
	it("extracts clean domain", () => {
		expect(getDomain("https://www.google.com/search")).toBe("google.com");
	});
});

describe("common/utils/url: compareUrls", () => {
	it("correctly identifies same URLs with different noise", () => {
		expect(compareUrls("http://google.com/", "https://www.google.com")).toBe(
			true,
		);
	});
});
