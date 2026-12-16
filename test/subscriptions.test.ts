import { afterEach, describe, expect, it, vi } from "vitest";
import { runSubscription } from "../src/services/subscriptions";

const parseEventDetails = vi.fn(async () => ({
	title: "Show",
	startDate: "2999-01-01",
}));
vi.mock("../src/services/ai-orchestrator", () => ({
	EventParserService: {
		create: () => ({ parseEventDetails, fetcher: { persistImage: vi.fn() } }),
	},
}));
vi.mock("../src/services/links", () => ({
	D1LinkService: {
		create: () => ({ addLink: async (url: string) => ({ url }) }),
	},
}));
vi.mock("../src/services/parse-cache", () => ({
	getCachedDetails: async () => null,
	cacheDetails: async () => {},
	isOver: () => false,
}));

const FEED = "https://example.com/cal.ics";
const db = { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) };
const sub = {
	id: "s",
	user_id: "u",
	url: FEED,
	timezone: "America/Los_Angeles",
	cursor: null,
	events_json: "[]",
};

describe("runSubscription", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("parses calendar feed events without asking the decider", async () => {
		const fetch = vi.fn(async (url: string) =>
			String(url).includes("decisions")
				? Response.json({ answers: { event: { noul: 0 } } })
				: new Response(
						"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:29990101T200000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
					),
		);
		vi.stubGlobal("fetch", fetch);
		await runSubscription({ DB: db } as unknown as Env, [sub]);
		expect(parseEventDetails).toHaveBeenCalledOnce();
		expect(
			fetch.mock.calls.some(([url]) => String(url).includes("decisions")),
		).toBe(false);
	});
});
