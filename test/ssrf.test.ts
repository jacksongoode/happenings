import { describe, expect, it } from "vitest";
import { isSafeUrl } from "../src/utils/url-server";

describe("isSafeUrl", () => {
	it("allows public hostname URLs", () => {
		expect(isSafeUrl("https://example.com/event/123")).toBe(true);
		expect(isSafeUrl("http://sub.example.co.jp/path")).toBe(true);
	});

	it("rejects non-http(s) protocols", () => {
		expect(isSafeUrl("ftp://example.com")).toBe(false);
		expect(isSafeUrl("file:///etc/passwd")).toBe(false);
	});

	it("rejects IP literals", () => {
		// Cloudflare's runtime blocks the actual fetch to private/disallowed
		// addresses (incl. DNS rebinding); this is a cheap pre-check.
		for (const url of [
			"http://127.0.0.1/",
			"http://10.0.0.1/",
			"http://169.254.169.254/",
			"http://8.8.8.8/",
			"http://[::1]/",
			"http://[fd00::1]/",
			"http://[::ffff:127.0.0.1]/",
		]) {
			expect(isSafeUrl(url)).toBe(false);
		}
	});
});
