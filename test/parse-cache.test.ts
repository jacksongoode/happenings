import { describe, expect, it, vi } from "vitest";
import { D1LinkService } from "../src/services/links";
import {
	PARSE_CACHE_TTL,
	cacheDetails,
	getCachedDetails,
	parseCacheKey,
} from "../src/services/parse-cache";
import { processSourceAndCreateEntry } from "../src/utils/happenings";
import { createMockD1 } from "./helpers/mock-d1";
import { createTestEventParserService } from "./helpers/mock-event-parser";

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

	describe("pasting a link", () => {
		const paste = async (kv: any) => {
			const parser = createTestEventParserService();
			const parse = vi
				.spyOn(parser, "parseEventDetails")
				.mockResolvedValue({ ...future } as any);
			const links = {
				addLink: vi.fn(async (url, details) => ({ url, details })),
			};
			const entry: any = await processSourceAndCreateEntry(
				parser,
				links as any,
				{ HAPPENINGS: kv } as unknown as Env,
				{ type: "url", url: URL },
				"https://happenings.now",
				"America/Los_Angeles",
			);
			return { entry, parse };
		};

		it("parses once, then returns the cached details instantly", async () => {
			const kv = fakeKv();
			const first = await paste(kv);
			expect(first.parse).toHaveBeenCalledTimes(1);
			const second = await paste(kv);
			expect(second.parse).not.toHaveBeenCalled();
			expect(second.entry.details.title).toBe("Show");
		});

		it("caches without the first visitor's timezone", async () => {
			const kv = fakeKv();
			const { entry } = await paste(kv);
			expect(entry.details.timezone).toBe("America/Los_Angeles");
			expect((await getCachedDetails(kv, URL))?.timezone).toBeUndefined();
		});
	});

	describe("deleting an entry", () => {
		const remove = async (url: string, details: any) => {
			const kv = fakeKv();
			await kv.put(parseCacheKey(url), JSON.stringify(details));
			const db = createMockD1([
				{
					id: "1",
					url,
					start_date: details.startDate,
					details_json: JSON.stringify(details),
				},
			]);
			await new D1LinkService(
				db,
				{ id: "u" } as any,
				undefined,
				undefined,
				kv,
			).deleteLinks(["1"]);
			return kv;
		};

		it("keeps upcoming events cached for other users", async () => {
			const kv = await remove(URL, future);
			expect(kv.store.has(parseCacheKey(URL))).toBe(true);
		});

		it("drops events that are over", async () => {
			const kv = await remove(URL, past);
			expect(kv.store.has(parseCacheKey(URL))).toBe(false);
		});
	});
});
