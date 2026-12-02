import { describe, expect, it, vi } from "vitest";
import {
	PARSE_CACHE_TTL,
	cacheDetails,
	getCachedDetails,
	parseCacheKey,
} from "../src/services/parse-cache";

const fakeKv = () => {
	const store = new Map<string, string>();
	return {
		store,
		get: vi.fn(async (k: string) => {
			const v = store.get(k);
			return v ? JSON.parse(v) : null;
		}),
		put: vi.fn(async (k: string, v: string) => void store.set(k, v)),
		delete: vi.fn(async (k: string) => void store.delete(k)),
	} as any;
};

const future = { title: "Show", startDate: "2999-01-01" };
const past = { title: "Old", startDate: "2000-01-01" };
const URL = "https://example.com/e";

describe("parse cache", () => {
	it("keeps upcoming events for 30 days", async () => {
		const kv = fakeKv();
		await cacheDetails(kv, URL, future);
		expect(kv.put).toHaveBeenCalledWith(
			parseCacheKey(URL),
			JSON.stringify(future),
			{ expirationTtl: PARSE_CACHE_TTL },
		);
		expect(PARSE_CACHE_TTL).toBe(30 * 24 * 3600);
		expect(await getCachedDetails(kv, URL)).toEqual(future);
	});

	it("does not cache events already over, failed parses or non-events", async () => {
		const kv = fakeKv();
		await cacheDetails(kv, URL, past);
		await cacheDetails(kv, URL, { title: "No date" });
		await cacheDetails(kv, URL, { ...future, isEvent: false });
		await cacheDetails(kv, URL, null);
		expect(kv.put).not.toHaveBeenCalled();
	});

	it("caches repeating events even when they started in the past", async () => {
		const kv = fakeKv();
		await cacheDetails(kv, URL, { ...past, isRepeating: true });
		expect(kv.put).toHaveBeenCalled();
	});

	it("shares one entry between URL spellings", () => {
		expect(parseCacheKey("https://www.instagram.com/p/abc/?img_index=2")).toBe(
			parseCacheKey("https://instagram.com/p/abc/"),
		);
	});
});
