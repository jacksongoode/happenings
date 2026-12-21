import dayjs from "dayjs";
import type { LinkEntry } from "../../../common/types";
import { DATE_FORMAT } from "../../../common/utils/datetime";
import { eventsByDay } from "../../../common/utils/event";
import {
	$dayFilter,
	$expandedEventId,
	$hiddenSources,
	$localEntries,
} from "../state";
import { getImageProxyUrl, trackHeight } from "../utils";
import { createMap } from "./map";
import { Icon } from "./templates";

/**
 * Month calendar of the list: dots mark each day's events, hovering a day scrolls the list
 * to it and clicking pins a filter to it. Beside the list on wide screens (shading the days
 * in view), a collapsible week strip above it on narrow ones. Offered once upcoming events
 * span enough days; the header button hides it. Its states live on <html> so first paint matches.
 */

const WIDE = matchMedia("(min-width: 75rem)");
const EXPANDED_KEY = "happenings_minimap_expanded";
const OFF_KEY = "happenings_minimap_off";
// A pointer must rest this long on a day before the list scrolls to it.
const HOVER_INTENT_MS = 120;

let anchor = dayjs().startOf("day");
let pinned: string | null = null;
let hovered: string | null = null;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let scrollBeforeFilter: number | null = null;
let expanded = localStorage.getItem(EXPANDED_KEY) === "true";
let byDay = new Map<string, LinkEntry[]>();
let shown: { from: dayjs.Dayjs; week: boolean } | null = null;

type PreviewTab = "image" | "map";

const geoMap = createMap();
let previewTab: PreviewTab = "image";
let previewId: string | null = null;
let previewFailed = "";
let photoDone = false;
let placeDone = false;
let placeFor: string | null = null;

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

const index = (from: dayjs.Dayjs, to: dayjs.Dayjs) => {
	const hidden = $hiddenSources.get();
	const visible = $localEntries
		.get()
		.filter((e) => !hidden.includes(e.details?.via ?? ""));
	return eventsByDay(visible, from, to);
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
	const button = document.getElementById("minimapButton");
	button?.setAttribute("aria-pressed", String(!off()));
	button?.setAttribute("title", off() ? "Show calendar" : "Hide calendar");
	if (off()) {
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
				<button type="button" class="icon-button minimap-nav" data-action="prev" aria-label="Previous ${step}">${Icon("chevron-down", 16)}</button>
				<button type="button" class="icon-button minimap-nav" data-action="next" aria-label="Next ${step}">${Icon("chevron-down", 16)}</button>
				<button type="button" class="icon-button minimap-nav minimap-toggle" data-action="toggle" aria-label="${expanded ? "Show one week" : "Show the whole month"}" aria-expanded="${expanded}">${Icon("chevron-down", 18)}</button>
			</div>
		</div>
		<div class="minimap-grid" role="group" aria-label="${anchor.format("MMMM YYYY")}">
			${["S", "M", "T", "W", "T", "F", "S"].map((w) => `<span class="minimap-weekday" aria-hidden="true">${w}</span>`).join("")}
			${days.join("")}
		</div>
		</div>
		<figure class="minimap-image" hidden>
			<div class="frame">
				<div class="minimap-tabs" role="tablist" aria-label="Event preview" hidden>
					<button type="button" role="tab" class="minimap-tab" data-preview-tab="image" aria-selected="true">Photo</button>
					<button type="button" role="tab" class="minimap-tab" data-preview-tab="map" aria-selected="false">Location</button>
				</div>
				<img alt="" />
			</div>
			<figcaption></figcaption>
		</figure>`;
	el.querySelector(".frame")!.append(geoMap.el);
	// The map frame matches the calendar card's height.
	el.style.setProperty(
		"--cal-h",
		`${el.querySelector<HTMLElement>(".minimap-card")!.offsetHeight}px`,
	);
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
	showPreview();
};

/**
 * Wide screens: the expanded event's photo or map, captioned with its title. The tabs and
 * frame are known from the card, but it stays loading until its content is: the photo, the
 * address, and the map's tiles too when there is no photo.
 */
const showPreview = (): void => {
	const fig = root()?.querySelector<HTMLElement>(".minimap-image");
	if (!fig) return;
	const id = $expandedEventId.get();
	const card = cardOf(id);
	const entry = id ? $localEntries.get().find((e) => e.id === id) : undefined;
	if (fig.hidden || id !== previewId) {
		// A new or reopened preview starts fresh rather than showing the previous one.
		photoDone = placeDone = false;
		placeFor = null;
		fig.querySelector(".frame > img")?.removeAttribute("src");
		fig.querySelector<HTMLElement>(".frame")?.style.removeProperty("--ratio");
	}
	if (id !== previewId) {
		previewId = id;
		previewTab = "image";
		previewFailed = "";
	}
	if (!WIDE.matches || !id || !card || !entry) {
		fig.hidden = true;
		return;
	}

	const details = entry.details ?? {};
	const src = card.dataset.imageUrl
		? getImageProxyUrl(card.dataset.imageUrl)
		: "";
	const location = details.location?.trim() ?? "";
	const query =
		details.mapLink && location && details.isPhysicalLocation !== false
			? location
			: "";
	const potentialMap = !!query && query !== previewFailed;
	if (!src && !potentialMap) {
		fig.hidden = true;
		return;
	}

	const tabs = fig.querySelector<HTMLElement>(".minimap-tabs")!;
	const frame = fig.querySelector<HTMLElement>(".frame")!;
	const img = frame.querySelector<HTMLImageElement>(":scope > img")!;
	const mapShown = potentialMap && (!src || previewTab === "map");
	const ready = (!src || photoDone) && (!potentialMap || placeDone);

	fig.hidden = false;
	frame.classList.toggle("loading", !ready);
	tabs.hidden = !(ready && src && potentialMap);
	tabs.querySelectorAll<HTMLElement>("[data-preview-tab]").forEach((tab) => {
		const selected = tab.dataset.previewTab === (mapShown ? "map" : "image");
		tab.setAttribute("aria-selected", String(selected));
		tab.tabIndex = selected ? 0 : -1;
	});
	// The photo keeps its own size while the taller map frame takes over.
	if (mapShown && !frame.classList.contains("map-view"))
		frame.style.setProperty("--photo-h", `${frame.offsetHeight}px`);
	frame.classList.toggle("map-view", mapShown);
	if (src && img.getAttribute("src") !== src) {
		frame.classList.remove("failed");
		const loaded = (ok: boolean) => () => {
			if (previewId !== id || !img.isConnected) return;
			if (ok)
				frame.style.setProperty(
					"--ratio",
					`${img.naturalWidth / img.naturalHeight || 4 / 3}`,
				);
			else frame.classList.add("failed");
			photoDone = true;
			showPreview();
		};
		img.onload = loaded(true);
		img.onerror = loaded(false);
		img.src = src;
	}
	fig.querySelector("figcaption")!.textContent =
		card.querySelector('[data-field="title"]')?.textContent ?? "";

	if (ready && mapShown) geoMap.paint();
	// The address is looked up even while the photo shows, so Location opens instantly.
	if (potentialMap && placeFor !== id) {
		placeFor = id;
		geoMap.set(query).then(async (found) => {
			if (previewId !== id) return;
			if (!found) {
				previewFailed = query;
				return showPreview();
			}
			if (!src) await geoMap.paint();
			if (previewId !== id) return;
			placeDone = true;
			showPreview();
		});
	}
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
		const tab =
			target.closest<HTMLElement>("[data-preview-tab]")?.dataset.previewTab;
		if (tab) {
			previewTab = tab === "map" ? "map" : "image";
			return showPreview();
		}
		const day = target.closest<HTMLElement>("[data-day]")?.dataset.day;
		const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
		// The thumbnail opens the card's own full-size preview.
		if (target.closest(".frame > img"))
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
		const target = e.target as HTMLElement;
		// The photo is already loading; reaching for Location starts the map's tiles.
		if (target.closest('[data-preview-tab="map"]')) geoMap.paint();
		if (e.pointerType !== "mouse") return;
		hover(target.closest<HTMLElement>("[data-day]")?.dataset.day ?? null);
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
	$expandedEventId.listen(showPreview);
	$localEntries.listen(() => requestAnimationFrame(render));
	$hiddenSources.listen(() => requestAnimationFrame(render));
	let mapDark = document.documentElement.classList.contains("dark");
	new MutationObserver(() => {
		const dark = document.documentElement.classList.contains("dark");
		if (dark === mapDark) return;
		mapDark = dark;
		showPreview();
	}).observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["class"],
	});
	render();
};
