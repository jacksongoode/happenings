import { afterEach, describe, expect, it, vi } from "vitest";
import { luma, lumaCalendar } from "../src/services/sources/luma";

const CAL = {
	api_id: "cal-1",
	slug: "tiat",
	name: "tiat",
	avatar_url: "https://images.lumacdn.com/a.png",
};
const page = (data: object) =>
	`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialData: data } } })}</script>`;
const FEED =
	"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:evt-1@events.lu.ma\r\nDTSTART:29990101T030000Z\r\nDESCRIPTION:Get up-to-date information at: https://luma.com/tiat-w8pi\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

/** A KV store backed by a Map. */
const kv = () => {
	const m = new Map<string, string>();
	return {
		get: async (k: string) => (m.has(k) ? JSON.parse(m.get(k)!) : null),
		put: async (k: string, v: string) => void m.set(k, v),
	};
};
const env = () =>
	({ SCRAPINGANT_API_KEY: "key", HAPPENINGS: kv() }) as unknown as Env;

/** Luma's API is rate-limited, as from Workers; the relay and the feed answer. */
const mockFetch = () =>
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const u = decodeURIComponent(String(url));
			if (u.includes("scrapingant"))
				return new Response(
					page(
						u.endsWith("/tiat")
							? { kind: "calendar", data: { calendar: CAL } }
							: { kind: "event", data: {} },
					),
				);
			if (u.includes("/ics/get?entity=calendar&id=cal-1"))
				return new Response(FEED);
			return new Response("", { status: 429 });
		}),
	);

describe("luma source", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("tells calendar pages from events, relaying when rate-limited", async () => {
		mockFetch();
		const e = env();
		expect(await lumaCalendar("https://luma.com/tiat", e)).toEqual(CAL);
		expect(await lumaCalendar("https://luma.com/tiat-w8pi", e)).toBeNull();
	});

	it("follows calendar pages, not events", async () => {
		mockFetch();
		expect(await luma.resolve("https://lu.ma/tiat", env())).toBe(
			"https://luma.com/tiat",
		);
		expect(await luma.resolve("https://luma.com/tiat-w8pi", env())).toBeNull();
	});

	it("caches calendars, so later checks fetch nothing", async () => {
		mockFetch();
		const e = env();
		await lumaCalendar("https://luma.com/tiat", e);
		const calls = vi.mocked(fetch).mock.calls.length;
		expect(await lumaCalendar("https://lu.ma/tiat", e)).toEqual(CAL);
		expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
	});

	it("reads the calendar's feed, labelled with its name and avatar", async () => {
		mockFetch();
		const { label, icon, events, items } = await luma.poll(
			"https://luma.com/tiat",
			env(),
			"America/Los_Angeles",
		);
		expect({ label, icon, events }).toEqual({
			label: "tiat",
			icon: CAL.avatar_url,
			events: true,
		});
		expect(items.map((i) => i.url)).toEqual(["https://luma.com/tiat-w8pi"]);
		expect(items[0].text).toContain(
			"DTSTART;TZID=America/Los_Angeles:29981231T190000",
		);
	});
});
