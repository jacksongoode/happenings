import { afterEach, describe, expect, it, vi } from "vitest";
import { icsEvents } from "../common/utils/ics";
import { subscriptionUrl } from "../common/utils/url";
import { lumaCalendarFeed } from "../src/services/parsers/luma";
import { ics } from "../src/services/sources/ics";

const FEED = "https://api.lu.ma/ics/get?entity=calendar&id=cal-1";
const event = (uid: string, start: string, extra = "") =>
	`BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;TZID=America/Los_Angeles:${start}\r\nSUMMARY:Long event na\r\n me\r\n${extra}END:VEVENT\r\n`;

describe("ics source", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("recognizes calendar feed links", () => {
		expect(subscriptionUrl("webcal://example.com/cal.ics")).toBe(
			"https://example.com/cal.ics",
		);
		expect(subscriptionUrl(FEED)).toBe(FEED);
		expect(subscriptionUrl("https://example.com/events")).toBeNull();
	});

	it("reads the soonest upcoming events, labelled by the calendar name", async () => {
		const body = `BEGIN:VCALENDAR\r\nX-WR-CALNAME:Venue\r\n${event("past", "20200101T200000")}${event("b", "29990102T200000", "URL:https://example.com/b\r\n")}${event("a", "29990101T200000")}END:VCALENDAR\r\n`;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(body)),
		);
		const { label, items } = await ics.poll(FEED, {} as Env);
		expect(label).toBe("Venue");
		expect(items.map((i) => i.url)).toEqual([
			`${FEED}&event=a`,
			"https://example.com/b",
		]);
		expect(items[0].text).toContain("SUMMARY:Long event name");
	});

	it("resolves Luma calendar pages to their feed, relaying when rate-limited", async () => {
		const page = (data: object) =>
			`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialData: data } } })}</script>`;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				const u = decodeURIComponent(String(url));
				if (!u.includes("scrapingant"))
					return new Response("", { status: 429 });
				return new Response(
					page(
						u.endsWith("/tiat")
							? { kind: "calendar", data: { calendar: { api_id: "cal-1" } } }
							: { kind: "event", data: {} },
					),
				);
			}),
		);
		const feed = (url: string) => lumaCalendarFeed(url, "key");
		expect(await feed("https://luma.com/tiat")).toBe(FEED);
		expect(await feed("https://luma.com/tiat-w8pi")).toBeNull();
		expect(await feed("https://example.com/tiat")).toBeNull();
	});

	it("links Luma events from their description, in local time, skipping cancelled ones", async () => {
		const body = `BEGIN:VCALENDAR\r\n${event("evt-1@events.lu.ma", "29990101T200000", "DESCRIPTION:Get up-to-date information at: https://luma.com/tiat-w8\r\n pi\\n\\nHosted by ash\r\nDTEND:29990102T030000Z\r\n")}${event("evt-2@events.lu.ma", "29990102T200000", "STATUS:CANCELLED\r\n")}END:VCALENDAR\r\n`;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(body)),
		);
		const { items } = await ics.poll(FEED, {} as Env, "America/Los_Angeles");
		expect(items.map((i) => i.url)).toEqual(["https://luma.com/tiat-w8pi"]);
		expect(items[0].text).toContain(
			"DTEND;TZID=America/Los_Angeles:29990101T190000",
		);
	});

	it("writes UTC times in the given zone, else this runtime's (as for uploads)", () => {
		const utc = "BEGIN:VEVENT\r\nDTSTART:29990101T000000Z\r\nEND:VEVENT\r\n";
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		expect(icsEvents(utc)[0]).toContain(`DTSTART;TZID=${zone}:`);
		expect(icsEvents(utc, "Asia/Tokyo")[0]).toContain(
			"DTSTART;TZID=Asia/Tokyo:29990101T090000",
		);
	});

	it("fails on a page that is not a calendar", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("<html>")),
		);
		await expect(ics.poll(FEED, {} as Env)).rejects.toThrow(
			"Could not read a calendar",
		);
	});
});
