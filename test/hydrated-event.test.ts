import { describe, expect, it } from "vitest";
import { findHydratedEvent } from "../src/services/parsers/utils";

describe("unit/services/parsers: findHydratedEvent", () => {
	it("picks the event object from __NEXT_DATA__, skipping look-alikes", () => {
		const data = {
			props: {
				i18n: { title: "Date and time", startDate: "Starts" },
				calendar: { name: "Gray Area", start_date: null, location: null },
				event: {
					id: "1",
					name: "Poetry Workshop",
					start_at: "2026-11-19T02:00:00.000Z",
					venue: { name: "Grand Theater", isPrivate: false },
					className: "x",
				},
			},
		};
		const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`;
		expect(findHydratedEvent(html)).toEqual({
			name: "Poetry Workshop",
			start_at: "2026-11-19T02:00:00.000Z",
			venue: { name: "Grand Theater" },
		});
	});

	it("reads Next.js RSC rows", () => {
		const row = `5:["$","$L1",null,${JSON.stringify({ eventName: "GENTLE AF", start: "2026-11-21T02:00:00.000Z", timezone: "America/New_York" })}]\n`;
		const html = `<script>self.__next_f.push([1,${JSON.stringify(row)}])</script>`;
		expect(findHydratedEvent(html)).toEqual({
			eventName: "GENTLE AF",
			start: "2026-11-21T02:00:00.000Z",
			timezone: "America/New_York",
		});
	});

	it("returns null without hydration data", () => {
		expect(findHydratedEvent("<html><body>Hi</body></html>")).toBeNull();
	});
});
