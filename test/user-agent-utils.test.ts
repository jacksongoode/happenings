import { describe, expect, it } from "vitest";
import { getRandomUserAgent, USER_AGENTS } from "../src/utils/user-agents";

describe("user-agent-utils", () => {
	describe("getRandomUserAgent", () => {
		it("should return a string", () => {
			const ua = getRandomUserAgent();
			expect(typeof ua).toBe("string");
			expect(ua.length).toBeGreaterThan(0);
		});

		it("should return a user agent from the generated list", () => {
			const ua = getRandomUserAgent();
			expect(USER_AGENTS).toContain(ua);
		});

		it("should return different user agents over multiple calls (probabilistic)", () => {
			// This test *could* flakily fail if the random function picks the same one 5 times in a row,
			// but with 100+ user agents, the probability is extremely low.
			const results = new Set();
			for (let i = 0; i < 5; i++) {
				results.add(getRandomUserAgent());
			}
			// We expect at least 2 unique user agents in 5 calls
			expect(results.size).toBeGreaterThan(1);
		});
	});
});
