import dayjs from "dayjs";
import { EVENT_CONSTANTS } from "../../../common/constants";
import type { LinkEntry } from "../../../common/types";
import {
	DATE_FORMAT,
	parseDisplayDateTime,
	parseTime,
} from "../../../common/utils/datetime";
import {
	$dayFilter,
	$expandedEventId,
	$hiddenSources,
	$localEntries,
} from "../state";
import { getImageProxyUrl, trackHeight } from "../utils";
import { Icon } from "./templates";

/**
 * Month calendar of the list: dots mark each day's events, hovering a day scrolls the list
 * to it and clicking pins a filter to it. Beside the list on wide screens (shading the days
 * in view), a collapsible week strip above it on narrow ones. Offered once upcoming events
 * span enough days; the header button hides it. Its states live on <html> so first paint matches.
 */

const WIDE = matchMedia("(min-width: 75rem)");
const EXPANDED_KEY = "happenings_minimap_expanded";
const NEEDED_KEY = "happenings_minimap_needed";
const OFF_KEY = "happenings_minimap_off";
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const MAX_SPAN_DAYS = 31;
const MIN_UPCOMING_DAYS = 3;
// A pointer must rest this long on a day before the list scrolls to it.
const HOVER_INTENT_MS = 120;

let anchor = dayjs().startOf("day");
let pinned: string | null = null;
let hovered: string | null = null;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let scrollBeforeFilter: number | null = null;
let expanded = localStorage.getItem(EXPANDED_KEY) === "true";
let byDay = new Map<string, LinkEntry[]>();
let rendered = false;
let shown: { from: dayjs.Dayjs; week: boolean } | null = null;

const root = () => document.getElementById("minimap");
const off = () => document.documentElement.classList.contains("minimap-off");
const weekView = () => !WIDE.matches && !expanded;

const visibleRange = () =>
	weekView()
		? [anchor.startOf("week"), anchor.endOf("week")]
		: [
				anchor.startOf("month").startOf("week"),
				anchor.endOf("month").endOf("week"),
			];

const startOf = (e: LinkEntry) =>
	e.details?.startDate || parseDisplayDateTime(e.details?.date).startDate;

const minutes = (e: LinkEntry) => {
	const t = parseTime(e.details?.startTime || e.details?.time?.split(" - ")[0]);
	return t ? t.hour() * 60 + t.minute() : 24 * 60;
};

/** Dates in [from, to] a repeating entry falls on. */
const occurrences = (e: LinkEntry, from: dayjs.Dayjs, to: dayjs.Dayjs) => {
	const start = dayjs(startOf(e));
	const rec = e.details?.recurrence;
	if (!start.isValid() || !rec) return [];
	const until = rec.until ? dayjs(rec.until) : null;
	const interval = rec.interval || 1;
	const days: string[] = [];
	for (let d = from; !d.isAfter(to, "day"); d = d.add(1, "day")) {
		if (d.isBefore(start, "day") || (until && d.isAfter(until, "day")))
			continue;
		const hit =
			rec.frequency === "daily"
				? d.diff(start, "day") % interval === 0
				: rec.frequency === "weekly"
					? (rec.days?.length
							? rec.days.includes(WEEKDAY_CODES[d.day()])
							: d.day() === start.day()) &&
						Math.floor(d.startOf("week").diff(start.startOf("week"), "week")) %
							interval ===
							0
					: rec.frequency === "monthly"
						? d.date() === start.date()
						: d.date() === start.date() && d.month() === start.month();
		if (hit) days.push(d.format(DATE_FORMAT));
	}
	return days;
};

/** Entries by day for [from, to], each day sorted by start time. */
const index = (from: dayjs.Dayjs, to: dayjs.Dayjs) => {
	const hidden = $hiddenSources.get();
	const days = new Map<string, LinkEntry[]>();
	const add = (day: string, e: LinkEntry) =>
		days.set(day, [...(days.get(day) ?? []), e]);

	for (const e of $localEntries.get()) {
		const d = e.details;
		if (!d || hidden.includes(d.via ?? "")) continue;
		if (d.title === EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE) continue;
		if (d.isRepeating) {
			for (const day of occurrences(e, from, to)) add(day, e);
			continue;
		}
		const start = dayjs(startOf(e));
		if (!start.isValid()) continue;
		const end = dayjs(d.endDate || start);
		const last = end.isAfter(start.add(MAX_SPAN_DAYS, "day"))
			? start.add(MAX_SPAN_DAYS, "day")
			: end;
		for (
			let day = start.isBefore(from) ? from : start;
			!day.isAfter(last, "day") && !day.isAfter(to, "day");
			day = day.add(1, "day")
		)
			add(day.format(DATE_FORMAT), e);
	}
	for (const list of days.values())
		list.sort((a, b) => minutes(a) - minutes(b));
	return days;
};

const dateSections = () =>
	[
		...document.querySelectorAll<HTMLElement>(
			'#linkList > [data-section-id^="date-"]',
		),
	].map((s) => [s, s.dataset.sectionId!.slice(5)] as const);

const cardOf = (id?: string | null) =>
	document.querySelector<HTMLElement>(
		`#linkList li.event-card[data-id="${id}"]`,
	);

const unpin = () => {
	pinned = null;
	render();
};

const entriesOn = (day: string) => index(dayjs(day), dayjs(day)).get(day) ?? [];

/** Whether upcoming dated events fall on enough different days to be worth a calendar. */
const needed = () => {
	const today = dayjs().format(DATE_FORMAT);
	const hidden = $hiddenSources.get();
	const days = new Set<string>();
	for (const e of $localEntries.get()) {
		const d = e.details;
		if (!d || d.isRepeating || hidden.includes(d.via ?? "")) continue;
		const start = startOf(e);
		if (start && (d.endDate || start) >= today) days.add(start);
		if (days.size >= MIN_UPCOMING_DAYS) return true;
	}
	return false;
};

/**
 * Filters the list to the pinned day, else shows everything. The list scrolls to
 * its top while filtered and back to where it was afterwards.
 */
const applyFilter = () => {
	const ids = pinned ? entriesOn(pinned).map((e) => e.id) : [];
	const next = pinned && ids.length ? { day: pinned, ids } : null;
	const current = $dayFilter.get();
	if (JSON.stringify(current) === JSON.stringify(next)) return;
	if (!current && next) scrollBeforeFilter = scrollY;
	$dayFilter.set(next);
	if (next) scrollTo({ top: 0 });
	else if (scrollBeforeFilter !== null) {
		scrollTo({ top: scrollBeforeFilter });
		scrollBeforeFilter = null;
	}
	markInView();
};

const Dots = (entries: LinkEntry[]) => {
	if (!entries.length) return `<span class="minimap-dots"></span>`;
	const dots = entries
		.slice(0, 3)
		.map(
			(e) =>
				`<span class="minimap-dot${e.details?.isRepeating ? " repeating" : ""}"></span>`,
		)
		.join("");
	const more = entries.length > 3 ? `<span class="minimap-more">+</span>` : "";
	return `<span class="minimap-dots" aria-hidden="true">${dots}${more}</span>`;
};

const Day = (d: dayjs.Dayjs) => {
	const key = d.format(DATE_FORMAT);
	const entries = byDay.get(key) ?? [];
	const today = dayjs();
	const classes = [
		"minimap-day",
		d.isSame(today, "day") && "today",
		d.isBefore(today, "day") && "past",
		!weekView() && d.month() !== anchor.month() && "outside",
		key === pinned && "pinned",
	]
		.filter(Boolean)
		.join(" ");
	const n = entries.length;
	const label = `${d.format("dddd, MMMM D")}${n ? `, ${n} ${n === 1 ? "event" : "events"}` : ""}`;
	return `<button type="button" class="${classes}" data-day="${key}" aria-label="${label}" aria-pressed="${key === pinned}">
		<span class="minimap-num">${d.date()}</span>${Dots(entries)}
	</button>`;
};

const render = () => {
	const el = root();
	if (!el) return;
	const html = document.documentElement;
	const isNeeded = needed();
	// Appearing mid-visit slides it in with the list (see main.css).
	if (rendered && html.classList.contains("minimap-needed") !== isNeeded)
		html.classList.add("minimap-moved");
	rendered = true;
	html.classList.toggle("minimap-needed", isNeeded);
	localStorage.setItem(NEEDED_KEY, String(isNeeded));
	const button = document.getElementById("minimapButton");
	button?.setAttribute("aria-pressed", String(!off()));
	button?.setAttribute("title", off() ? "Show calendar" : "Hide calendar");
	if (!isNeeded || off()) {
		pinned = hovered = null;
		return applyFilter();
	}
	const [from, to] = visibleRange();
	byDay = index(from, to);
	const days: string[] = [];
	for (let d = from; !d.isAfter(to, "day"); d = d.add(1, "day"))
		days.push(Day(d));

	const monthCount = new Set(
		[...index(anchor.startOf("month"), anchor.endOf("month")).values()]
			.flat()
			.filter((e) => !e.details?.isRepeating),
	).size;
	const step = weekView() ? "week" : "month";
	const focused = (document.activeElement as HTMLElement | null)?.dataset?.day;

	el.classList.toggle("expanded", !weekView());
	el.innerHTML = `
		<div class="minimap-card">
		<div class="minimap-header">
			<div class="flex items-baseline gap-1.5 min-w-0">
				<button type="button" class="minimap-title" data-action="today" title="Back to today">
					${anchor.format(anchor.year() === dayjs().year() ? "MMMM" : "MMMM YYYY")}
				</button>
				<span class="minimap-count">${monthCount ? `· ${monthCount} ${monthCount === 1 ? "event" : "events"}` : ""}</span>
			</div>
			<div class="flex items-center">
				<button type="button" class="minimap-nav" data-action="prev" aria-label="Previous ${step}">${Icon("chevron-down", 16)}</button>
				<button type="button" class="minimap-nav" data-action="next" aria-label="Next ${step}">${Icon("chevron-down", 16)}</button>
				<button type="button" class="minimap-nav minimap-toggle" data-action="toggle" aria-label="${expanded ? "Show one week" : "Show the whole month"}" aria-expanded="${expanded}">${Icon("chevron-down", 18)}</button>
			</div>
		</div>
		<div class="minimap-grid" role="group" aria-label="${anchor.format("MMMM YYYY")}">
			${["S", "M", "T", "W", "T", "F", "S"].map((w) => `<span class="minimap-weekday" aria-hidden="true">${w}</span>`).join("")}
			${days.join("")}
		</div>
		</div>
		<figure class="minimap-image" hidden><div class="frame"><img alt="" /></div><figcaption></figcaption></figure>`;
	// Moving to another week or month slides the new days in from that side.
	if (
		shown?.week === weekView() &&
		!shown.from.isSame(from, "day") &&
		!matchMedia("(prefers-reduced-motion: reduce)").matches
	)
		el.querySelector(".minimap-grid")?.animate(
			[
				{
					opacity: 0,
					transform: `translateX(${from.isAfter(shown.from) ? 1 : -1}rem)`,
				},
				{ opacity: 1, transform: "none" },
			],
			{ duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
		);
	shown = { from, week: weekView() };
	if (focused)
		(el.querySelector(`[data-day="${focused}"]`) as HTMLElement)?.focus();
	applyFilter();
	markInView();
	showImage();
};

/** Wide screens: the expanded event's image, as a thumbnail captioned with its title. */
const showImage = () => {
	const fig = root()?.querySelector<HTMLElement>(".minimap-image");
	if (!fig) return;
	const card = cardOf($expandedEventId.get());
	const src = card?.dataset.imageUrl && getImageProxyUrl(card.dataset.imageUrl);
	const frame = fig.querySelector<HTMLElement>(".frame")!;
	const img = frame.querySelector("img")!;
	if (fig.hidden) {
		// Reopening starts fresh rather than showing the previous image.
		img.removeAttribute("src");
		frame.style.removeProperty("--ratio");
	}
	fig.hidden = !src;
	if (!src) return; // keeps the last image while it fades out
	if (img.getAttribute("src") !== src) {
		// The frame keeps its size while loading, then eases to the image's own ratio.
		frame.className = "frame loading";
		img.onload = () => {
			frame.style.setProperty(
				"--ratio",
				`${img.naturalWidth / img.naturalHeight || 4 / 3}`,
			);
			frame.className = "frame";
		};
		img.onerror = () => (frame.className = "frame failed");
		img.src = src;
	}
	fig.querySelector("figcaption")!.textContent =
		card.querySelector('[data-field="title"]')?.textContent ?? "";
};

/** Wide screens: shade the days whose sections are on screen, like a minimap's viewport. */
const markInView = () => {
	const el = root();
	if (!el) return;
	const inView: string[] = [];
	if (WIDE.matches && !$dayFilter.get()) {
		const top =
			document.querySelector(".sticky-header")?.getBoundingClientRect()
				.bottom ?? 0;
		for (const [s, day] of dateSections()) {
			const r = s.getBoundingClientRect();
			if (r.bottom > top && r.top < innerHeight) inView.push(day);
		}
	}
	const [first, last] = [inView[0], inView.at(-1)];
	const within = (d?: Element | null) => {
		const day = (d as HTMLElement | null)?.dataset?.day;
		return !!first && !!day && day >= first && day <= last!;
	};
	// One band per week row, rounded only where it starts and ends.
	el.querySelectorAll<HTMLElement>(".minimap-day").forEach((d) => {
		const col = dayjs(d.dataset.day).day();
		const on = within(d);
		d.classList.toggle("in-view", on);
		d.classList.toggle(
			"band-start",
			on && (col === 0 || !within(d.previousElementSibling)),
		);
		d.classList.toggle(
			"band-end",
			on && (col === 6 || !within(d.nextElementSibling)),
		);
	});
};

/**
 * Marks a day's cards and scrolls to its section, or to the section holding its
 * first card (past, repeating, or an earlier start); null just clears the marks.
 */
const scrollToDay = (day: string | null) => {
	const ids = day ? entriesOn(day).map((e) => e.id) : [];
	document
		.querySelectorAll<HTMLElement>("#linkList li.event-card[data-id]")
		.forEach((c) =>
			c.classList.toggle("minimap-hit", ids.includes(c.dataset.id!)),
		);
	const section =
		document.querySelector(`#linkList > [data-section-id="date-${day}"]`) ??
		cardOf(ids[0])?.closest("#linkList > li");
	section?.scrollIntoView({ behavior: "smooth", block: "start" });
};

/** Hovering a day scrolls to it, except while a day is pinned; empty days are skipped. */
const hover = (day: string | null) => {
	clearTimeout(hoverTimer);
	const next = !pinned && day && byDay.get(day)?.length ? day : null;
	if (next === hovered) return;
	if (next === null) {
		hovered = null;
		return scrollToDay(null);
	}
	hoverTimer = setTimeout(() => {
		hovered = next;
		scrollToDay(next);
	}, HOVER_INTENT_MS);
};

export const initMinimap = () => {
	const el = root();
	if (!el) return;

	el.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		const day = target.closest<HTMLElement>("[data-day]")?.dataset.day;
		const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
		// The thumbnail opens the card's own full-size preview.
		if (target.closest(".frame img"))
			return cardOf($expandedEventId.get())
				?.querySelector<HTMLElement>(".preview-btn")
				?.click();
		clearTimeout(hoverTimer);
		if (day) {
			// Clicking the pinned day, or a day with nothing on, shows everything again.
			pinned = pinned === day || !byDay.get(day)?.length ? null : day;
			hovered = null;
			scrollToDay(null);
			if (pinned && weekView()) anchor = dayjs(pinned);
			return render();
		}
		const step = weekView() ? "week" : "month";
		if (action === "prev") anchor = anchor.subtract(1, step);
		else if (action === "next") anchor = anchor.add(1, step);
		else if (action === "today") anchor = dayjs().startOf("day");
		else if (action === "toggle") {
			expanded = !expanded;
			localStorage.setItem(EXPANDED_KEY, String(expanded));
		} else return;
		hovered = null;
		render();
	});

	document.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		if (target.closest('[data-action="clear-day"]')) unpin();
		else if (target.closest("#minimapButton")) {
			const hide = !off();
			document.documentElement.classList.add("minimap-moved");
			document.documentElement.classList.toggle("minimap-off", hide);
			localStorage.setItem(OFF_KEY, String(hide));
			render();
		}
	});

	el.addEventListener("pointerover", (e) => {
		if (e.pointerType !== "mouse") return;
		hover(
			(e.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset
				.day ?? null,
		);
	});
	el.addEventListener("pointerleave", () => hover(null));
	el.addEventListener("focusin", (e) => {
		const target = e.target as HTMLElement;
		if (target.dataset.day && target.matches(":focus-visible"))
			hover(target.dataset.day);
	});
	el.addEventListener("focusout", (e) => {
		if (!el.contains(e.relatedTarget as Node)) hover(null);
	});
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape" && pinned && !document.querySelector("dialog[open]"))
			unpin();
	});

	// The strip's height, so days scroll and pin clear of it (app.ts measures the header).
	const rail = document.querySelector<HTMLElement>(".minimap-rail");
	trackHeight(rail, "--rail-h");

	// Narrow: the strip shows the week (or month) of the day section under it.
	const followScroll = () => {
		if (WIDE.matches || off() || $dayFilter.get() || !rail) return;
		const line = rail.getBoundingClientRect().bottom + 24;
		let day = dayjs().startOf("day");
		for (const [s, d] of dateSections()) {
			if (s.getBoundingClientRect().top > line) break;
			day = dayjs(d);
		}
		if (day.isSame(anchor, weekView() ? "week" : "month")) return;
		anchor = day;
		render();
	};

	let frame = 0;
	addEventListener(
		"scroll",
		() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				markInView();
				followScroll();
			});
		},
		{ passive: true },
	);
	WIDE.addEventListener("change", () => {
		if (pinned) anchor = dayjs(pinned);
		render();
	});
	$expandedEventId.listen(showImage);
	$localEntries.listen(() => requestAnimationFrame(render));
	$hiddenSources.listen(() => requestAnimationFrame(render));
	render();
};
