import { describe, expect, it } from "vitest";
import { CalendarPage, LumaParser } from "../src/services/parsers/luma";

const payload = {
	kind: "event",
	data: {
		event: {
			name: "Computational Poetry [Workshop]",
			start_at: "2026-11-19T02:00:00.000Z",
			end_at: "2026-11-19T04:00:00.000Z",
			timezone: "America/Los_Angeles",
			location_type: "offline",
			url: "go4cy77h",
			cover_url: "https://images.lumacdn.com/uploads/fr/cover.png",
			geo_address_info: {
				address: "Gray Area / Grand Theater",
				full_address:
					"Gray Area / Grand Theater, 2665 Mission St, San Francisco",
			},
		},
		calendar: { avatar_url: "https://images.lumacdn.com/calendars/a.png" },
		hosts: [{ name: "Gray Area" }],
		ticket_info: {
			is_free: false,
			spots_remaining: 3,
			price: { cents: 2500, currency: "usd", is_flexible: true },
		},
		description_mirror: {
			type: "doc",
			content: [
				{ type: "paragraph", content: [{ type: "text", text: "Bring:" }] },
				{
					type: "bullet_list",
					content: [
						{
							type: "list_item",
							content: [
								{
									type: "paragraph",
									content: [{ type: "text", text: "Laptop" }],
								},
							],
						},
					],
				},
			],
		},
	},
};

describe("unit/services/luma-parser: parseContent", () => {
	const parser = new LumaParser();

	it("maps the API payload, converting UTC to the event's zone", () => {
		expect(parser.parseContent(payload)).toEqual({
			title: "Computational Poetry [Workshop]",
			description: "Bring:\n• Laptop",
			location_title: "Gray Area / Grand Theater",
			location: "Gray Area / Grand Theater, 2665 Mission St, San Francisco",
			organizer: "Gray Area",
			price: "Pay what you want (suggested $25), 3 spots left",
			image: "https://images.lumacdn.com/uploads/fr/cover.png",
			icon: "https://images.lumacdn.com/calendars/a.png",
			startDate: "2026-11-18",
			endDate: "2026-11-18",
			startTime: "18:00",
			endTime: "20:00",
			timezone: "America/Los_Angeles",
			time: "18:00 - 20:00",
			sortDateTime: "2026-11-18T18:00:00-08:00",
			isPhysicalLocation: true,
			url: "https://luma.com/go4cy77h",
		});
	});

	it("reads the same payload from __NEXT_DATA__ in page HTML", () => {
		const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
			{ props: { pageProps: { initialData: payload } } },
		)}</script>`;
		expect(parser.parseContent(html)).toEqual(parser.parseContent(payload));
	});

	it("points a calendar's page to what to subscribe to", () => {
		const page = (calendar: object) => () =>
			parser.parseContent({ kind: "calendar", data: { calendar } });
		expect(page({ api_id: "cal-1", slug: "tiat" })).toThrow(
			new CalendarPage("https://luma.com/tiat"),
		);
		expect(page({ api_id: "cal-1" })).toThrow(
			new CalendarPage("https://luma.com/calendar/cal-1"),
		);
	});

	it("throws for pages it can't read", () => {
		for (const html of [
			"<html></html>",
			'<script id="__NEXT_DATA__" type="application/json">{oops</script>',
		])
			expect(() => parser.parseContent(html)).toThrow("Could not read");
	});
});
