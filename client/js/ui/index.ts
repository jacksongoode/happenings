import { onSet } from "nanostores";
import dayjs from "dayjs";
import { EVENT_CONSTANTS } from "../../../common/constants";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { DATE_FORMAT } from "../../../common/utils/datetime";
import { API } from "../api";
import {
	$dayFilter,
	$expandedEventId,
	$hiddenSources,
	$localEntries,
	setLocalEntries,
} from "../state";
import { cacheFavicons, syncTheme } from "../utils";
import { handleEditMode, restoreFields, showImagePreview } from "./actions";
import { groupEntriesByDate, isPastEvent } from "../controllers";
import { sortEntries } from "../utils";
import {
	CardExpanded,
	CardHeader,
	Icon,
	PastEventsHeader,
	RepeatingEventsHeader,
	SectionDivider,
} from "./templates";

// --- Module State ---
type Status = {
	message: string;
	isError?: boolean;
	pending?: boolean;
	info?: boolean;
};
let statusTimeout: ReturnType<typeof setTimeout> | undefined;
const eventListeners = new Map<string, ((data: any) => void)[]>();
let delegationInitialized = false;
let animateList = false;
const leaving = new WeakSet<Element>();

// --- Event Bus ---
export const on = (event: string, callback: (data: any) => void) => {
	if (!eventListeners.has(event)) eventListeners.set(event, []);
	const handlers = eventListeners.get(event)!;
	if (!handlers.includes(callback)) handlers.push(callback);
};

export const emit = (event: string, data: any) => {
	eventListeners.get(event)?.forEach((callback) => {
		callback(data);
	});
};

// --- DOM Helpers ---
const isMobile = () => window.innerWidth < 640;

const getDialogs = () => {
	const dialog = document.getElementById("imagePopover");
	const img = dialog?.querySelector("img") as HTMLImageElement | null;
	const popover = document.getElementById("eventPopover");
	return { dialog, img, eventPopover: popover };
};

const setExpansionState = (item: HTMLElement, expand: boolean): void => {
	const details = item.querySelector(
		":scope > .expandedDetails",
	) as HTMLElement;
	if (!details) return;

	item.setAttribute("aria-expanded", String(expand));
	details.classList.toggle("expanding", expand);

	if (!expand && item.classList.contains("editing")) {
		restoreFields(item);
	}
};

const showEventModal = (entry: LinkEntry) => {
	const dialogs = getDialogs();
	if (!dialogs.eventPopover) return;

	syncTheme(dialogs.eventPopover);

	const modalContent = document.createElement("div");
	modalContent.className = "p-2";
	const li = renderEventCard(entry);
	li.classList.add("modal-card");
	li.removeAttribute("tabindex");
	modalContent.appendChild(li);

	dialogs.eventPopover.innerHTML = "";
	dialogs.eventPopover.appendChild(modalContent);
	setExpansionState(li, true);

	(dialogs.eventPopover as HTMLDialogElement).showModal();
	(document.activeElement as HTMLElement)?.blur();
};

const toggleItemExpansion = (listItem: HTMLElement): void => {
	if (isMobile()) {
		listItem.blur();
		const entryId = listItem.dataset.id;
		const entry = $localEntries.get().find((e) => e.id === entryId);
		if (entry) showEventModal(entry);
		return;
	}

	const entryId = listItem.dataset.id;
	if (!entryId) return;

	// Toggle: collapse if already expanded, otherwise expand this one.
	// The store drives all DOM updates via applyExpansionState.
	$expandedEventId.set($expandedEventId.get() === entryId ? null : entryId);
};

// --- Rendering Core ---
const getEventCardContent = (entry: LinkEntry): string => {
	const details = entry.details || ({} as EntryDetails);
	const isLoading = !entry.details;
	const url = entry.url;

	return `
		${CardHeader(entry, isLoading, url, details)}
		<div class="expandedDetails bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700">
			<div class="expandedDetails-content">
				${CardExpanded(isLoading, url, details, entry.id)}
			</div>
		</div>
	`;
};

const updateEventCard = (li: HTMLElement, entry: LinkEntry): HTMLElement => {
	const details = entry.details || ({} as EntryDetails);
	if (details?.image) li.dataset.imageUrl = details.image;
	else delete li.dataset.imageUrl;

	// Only update innerHTML if we aren't in the middle of an edit
	if (!li.classList.contains("editing")) {
		const newHtml = getEventCardContent(entry);
		if (li.innerHTML !== newHtml) {
			li.innerHTML = newHtml;
		}
		// Sync expansion state from the store after innerHTML replacement
		const isExpanded = $expandedEventId.get() === entry.id;
		setExpansionState(li, isExpanded);
	}

	return li;
};

const renderEventCard = (entry: LinkEntry): HTMLElement => {
	const url = entry.url;
	// Loading entries may not have a url yet (photo upload) — still render their card.
	if (!url && entry.details) return document.createElement("li");

	const li = document.createElement("li");
	li.className = "event-card";
	li.dataset.url = encodeURIComponent(url);
	li.dataset.id = entry.id;
	li.tabIndex = 0;
	li.setAttribute("role", "button");
	li.setAttribute("aria-expanded", "false");

	return updateEventCard(li, entry);
};

/** Expands a list item from zero height; reversed, collapses it. */
const expand = (el: Element, direction: PlaybackDirection = "normal") =>
	el.animate(
		[
			{ height: 0, marginBottom: 0, opacity: 0, overflow: "clip" },
			{ height: `${(el as HTMLElement).offsetHeight}px`, overflow: "clip" },
		],
		{ duration: 150, easing: "ease-out", direction },
	);

/** Collapses an item out; it keeps its place until gone. */
const removeItem = (el: Element) => {
	if (!animateList) return el.remove();
	leaving.add(el);
	expand(el, "reverse").finished.then(() => {
		el.remove();
		saveListHtml(document.getElementById("linkList")!);
	});
};

/** Orders a container's items, expanding in the ones not yet on the page. */
const placeItems = (container: Element, els: Element[]) => {
	let ref = container.firstElementChild;
	for (const el of els) {
		while (ref && leaving.has(ref)) ref = ref.nextElementSibling;
		if (el === ref) {
			ref = ref.nextElementSibling;
			continue;
		}
		const isNew = !el.isConnected;
		container.insertBefore(el, ref);
		if (isNew && animateList) expand(el);
	}
};

const updateSectionChildren = (
	sectionEl: HTMLElement,
	sectionData: { data: LinkEntry[]; label?: string; type?: string },
) => {
	const container =
		sectionEl.querySelector(".events-list") ||
		sectionEl.querySelector(".events-container");
	if (!container) return;
	const newEntries = sectionData.data;
	const existingCardsMap = new Map<string, HTMLElement>();
	container.querySelectorAll("li.event-card[data-id]").forEach((card) => {
		const htmlCard = card as HTMLElement;
		if (htmlCard.dataset.id && !leaving.has(card))
			existingCardsMap.set(htmlCard.dataset.id, htmlCard);
	});

	const newCardElements = newEntries.map((entry) => {
		let cardEl = existingCardsMap.get(entry.id);
		if (cardEl) {
			existingCardsMap.delete(entry.id);
			updateEventCard(cardEl, entry);
		} else {
			cardEl = renderEventCard(entry);
		}
		return cardEl;
	});

	existingCardsMap.forEach(removeItem);
	placeItems(container, newCardElements);

	if (isCollapsibleSection(sectionEl.getAttribute("data-role") || undefined)) {
		const countEl = sectionEl.querySelector("h3");
		if (countEl) {
			const label = sectionData.label || sectionData.type;
			countEl.textContent = `${label} (${newEntries.length})`;
		}
	}
};

const createSection = (
	sectionId: string,
	label: string,
	entries: LinkEntry[],
	dateObj: dayjs.Dayjs | null,
	clearable = false,
): HTMLElement => {
	const section = document.createElement("li");
	section.className = "day-section";
	section.dataset.sectionId = sectionId;

	const dateLabel = dateObj
		? dateObj.format(
				dateObj.year() !== dayjs().year()
					? "dddd, MMMM D, YYYY"
					: "dddd, MMMM D",
			)
		: label;

	section.innerHTML = `
		${SectionDivider(dateLabel, clearable)}
		<ul class="events-container space-y-3"></ul>
	`;

	const container = section.querySelector(".events-container");
	if (container) {
		entries.forEach((entry) => {
			const card = renderEventCard(entry);
			container.appendChild(card);
		});
	}
	return section;
};

const toggleSection = (sectionLi: HTMLElement) => {
	const isExpanding = sectionLi.getAttribute("aria-expanded") !== "true";
	setExpansionState(sectionLi, isExpanding);
	const toggleButton = sectionLi.querySelector(".toggle-indicator");
	if (toggleButton) toggleButton.classList.toggle("rotate-180", isExpanding);
};

const handleClearPast = async (btn: HTMLButtonElement) => {
	const pastIds = $localEntries
		.get()
		.filter(
			(entry) => !entry.details?.isRepeating && isPastEvent(entry.details),
		)
		.map((entry) => entry.id)
		.filter(Boolean) as string[];

	if (
		pastIds.length === 0 ||
		!confirm(`Delete all ${pastIds.length} past events?`)
	)
		return;

	btn.disabled = true;
	const originalText = btn.textContent;
	btn.textContent = "Clearing...";
	emit("statusUpdate", {
		message: `Deleting ${pastIds.length} past event(s)`,
		pending: true,
	});
	try {
		await API.delete(pastIds);
		emit("statusUpdate", {
			message: `Deleted ${pastIds.length} past event(s)`,
		});
		const deletedSet = new Set(pastIds);
		setLocalEntries(
			$localEntries
				.get()
				.filter((entry) => !entry.id || !deletedSet.has(entry.id)),
		);
	} catch {
		emit("statusUpdate", {
			message: "Error deleting past events",
			isError: true,
		});
		refreshList();
	} finally {
		btn.disabled = false;
		btn.textContent = originalText;
	}
};

const isCollapsibleSection = (role?: string) =>
	Object.values(SECTION_ROLES).includes(
		role as (typeof SECTION_ROLES)[keyof typeof SECTION_ROLES],
	);

const createCollapsibleEventsSection = (
	entries: LinkEntry[],
	role: string,
	sectionId: string,
	headerFn: (count: number) => string,
): HTMLElement => {
	const sectionLi = document.createElement("li");
	sectionLi.className = "event-card";
	sectionLi.tabIndex = 0;
	sectionLi.setAttribute("role", "button");
	sectionLi.setAttribute("aria-expanded", "false");
	sectionLi.dataset.role = role;
	sectionLi.dataset.sectionId = sectionId;

	sectionLi.innerHTML = `
		${headerFn(entries.length)}
		<div class="expandedDetails bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700">
			<div class="expandedDetails-content"><ul class="events-list space-y-3 px-2 py-4 max-h-[1000px] overflow-y-auto"></ul></div>
		</div>
	`;

	const innerUl = sectionLi.querySelector(".events-list");
	if (innerUl) {
		entries.forEach((entry) => {
			innerUl.appendChild(renderEventCard(entry));
		});
	}

	return sectionLi;
};

// --- API & State Actions ---
export const clearInput = (): void => {
	const linkInput = document.getElementById(
		"linkInput",
	) as HTMLTextAreaElement | null;
	if (linkInput) linkInput.value = "";
};

export const refreshList = async (): Promise<void> => {
	try {
		const { initializeData } = await import("../app");
		await initializeData();
	} catch {
		emit("statusUpdate", {
			message: "Failed to refresh event list",
			isError: true,
		});
	}
};

// --- Orchestration ---
const SECTION_ROLES = {
	repeating: "repeating-events-container",
	past: "past-events-container",
} as const;

const SECTION_HEADERS = {
	[SECTION_ROLES.repeating]: RepeatingEventsHeader,
	[SECTION_ROLES.past]: PastEventsHeader,
} as const;

export const renderList = (entries: LinkEntry[], animate = false): void => {
	const list = document.getElementById("linkList");
	if (!list) return;
	const hidden = $hiddenSources.get();
	// Changes to a shown list animate; a list loading into an empty page just appears.
	animateList =
		animate &&
		(list.classList.contains("list-visible") ||
			entries.some((e) => e.id.startsWith("temp-")));
	entries = entries.filter((e) => !hidden.includes(e.details?.via ?? ""));

	const repeating: LinkEntry[] = [];
	const loading: LinkEntry[] = [];
	const failed: LinkEntry[] = [];
	const undated: LinkEntry[] = [];
	let future: LinkEntry[] = [];
	let past: LinkEntry[] = [];

	entries.forEach((e) => {
		if (!e.details) {
			loading.push(e);
		} else {
			const d = e.details;
			if (d.title === EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE) {
				failed.push(e);
				return;
			}
			if (d.isRepeating) {
				repeating.push(e);
				return;
			}
			const isTBD = !d.date || d.date === EVENT_CONSTANTS.DATE_TBD;
			if (isTBD) {
				undated.push(e);
			} else if (isPastEvent(d)) {
				past.push(e);
			} else {
				future.push(e);
			}
		}
	});

	past = sortEntries(past);
	future = sortEntries(future);

	const sections: {
		id: string;
		type: string;
		data: LinkEntry[];
		label: string;
		date?: dayjs.Dayjs;
	}[] = [];
	if (past.length > 0)
		sections.push({
			id: "past-events",
			type: "past",
			data: past,
			label: "Past Events",
		});
	if (repeating.length > 0)
		sections.push({
			id: "repeating-events",
			type: "repeating",
			data: repeating,
			label: "Repeating Events",
		});
	if (loading.length > 0)
		sections.push({
			id: "loading",
			type: "loading",
			data: loading,
			label: "Fetching details",
		});
	if (failed.length > 0)
		sections.push({
			id: "failed",
			type: "failed",
			data: failed,
			label: "Unknown details",
		});
	if (undated.length > 0)
		sections.push({
			id: "undated",
			type: "undated",
			data: undated,
			label: "Upcoming",
		});

	groupEntriesByDate(future).forEach((g) => {
		sections.push({
			id: `date-${g.date.format(DATE_FORMAT)}`,
			type: "future",
			data: g.entries,
			label: "",
			date: g.date,
		});
	});

	// A calendar day filter shows only that day, repeating and past entries included.
	const filter = $dayFilter.get();
	if (filter) {
		const byId = new Map(entries.map((e) => [e.id, e]));
		// Its own id, so its divider is built with the clear button.
		sections.splice(0, sections.length, {
			id: `filter-${filter.day}`,
			type: "pinned",
			data: filter.ids.flatMap((id) => byId.get(id) ?? []),
			label: "",
			date: dayjs(filter.day),
		});
	}

	const existing = new Map<string, HTMLElement>();
	list.querySelectorAll("[data-section-id]").forEach((el) => {
		if (!leaving.has(el))
			existing.set((el as HTMLElement).dataset.sectionId!, el as HTMLElement);
	});

	const newEls = sections.map((s) => {
		const role = SECTION_ROLES[s.type as keyof typeof SECTION_ROLES] ?? null;

		if (role) {
			const el = existing.get(s.id);
			if (el) {
				updateSectionChildren(el, s);
				existing.delete(s.id);
				return el;
			}
			const headerFn = SECTION_HEADERS[role];
			return createCollapsibleEventsSection(s.data, role, s.id, headerFn);
		}

		let el = existing.get(s.id);
		if (el) {
			updateSectionChildren(el, s);
			existing.delete(s.id);
		} else {
			el = createSection(
				s.id,
				s.label,
				s.data,
				s.date || null,
				s.type === "pinned",
			);
		}
		return el;
	});

	existing.forEach(removeItem);
	placeItems(list, newEls);

	list.classList.toggle("list-visible", entries.length > 0);
	if (entries.length === 0) {
		document.documentElement.classList.remove("has-cached-entries");
	}

	saveListHtml(list);
	// Saved again once new favicons are inlined, so first paint never waits on them.
	cacheFavicons(list).then((added) => added && saveListHtml(list));
};

// Keep the first-paint HTML cache (injected by an inline script before the
// bundle mounts) in sync with the current list.
const saveListHtml = (list: HTMLElement) => {
	try {
		if (typeof localStorage !== "undefined" && !$dayFilter.get()) {
			localStorage.setItem("happenings_list_html", list.innerHTML);
		}
	} catch (e) {
		console.warn("Could not cache list HTML", e);
	}
};

export const initEventDelegation = (): void => {
	if (delegationInitialized) return;
	delegationInitialized = true;

	on("deleteEntry", (id: string) => {
		// If the expanded card is being deleted, collapse it
		if ($expandedEventId.get() === id) $expandedEventId.set(null);

		setLocalEntries($localEntries.get().filter((e) => e.id !== id));
		emit("statusUpdate", { message: "Deleting event", pending: true });
		API.delete([id])
			.then(() => emit("statusUpdate", { message: "Event deleted" }))
			.catch(() => {
				emit("statusUpdate", {
					message: "Failed to delete event. Restoring list.",
					isError: true,
				});
				refreshList();
			});
	});

	/** A pending status spins until the next status resolves it to a check or x. */
	on("statusUpdate", (data: Status) => {
		const statusBar = document.getElementById("statusBar");
		if (!statusBar) return;
		clearTimeout(statusTimeout);
		statusBar.innerHTML = `
			<div class="flex items-center gap-3">
				${
					data.pending
						? `<span class="block size-4 shrink-0 rounded-full border-2 border-current border-t-transparent animate-spin"></span>`
						: `<span class="status-icon">${Icon(data.isError ? "x" : data.info ? "info" : "check")}</span>`
				}
				<span class="truncate min-w-0">${data.message}</span>
			</div>
		`.trim();
		statusBar.classList.toggle("error", data.isError || false);
		statusBar.classList.add("visible");
		statusTimeout = setTimeout(
			() => statusBar.classList.remove("visible"),
			data.pending ? 60000 : 3000,
		);
	});

	document.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		if (target.id === "eventPopover") {
			(target as HTMLDialogElement).close();
			return;
		}
		handleListClick(e);
	});

	document.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") {
			const target = e.target as HTMLElement;
			const card = target.closest("li.event-card") as HTMLElement;

			// Only trigger if we are focusing the card itself and NOT an input/button inside it
			if (
				card &&
				(target === card || !target.closest("button, a, input, textarea"))
			) {
				e.preventDefault();
				if (isCollapsibleSection(card.dataset.role)) {
					toggleSection(card);
				} else {
					toggleItemExpansion(card);
				}
			}
		}
	});
};

const handleListClick = (e: MouseEvent) => {
	const target = e.target as HTMLElement;
	const listItem = target.closest("li.event-card") as HTMLElement | null;
	if (!listItem) return;

	// Handle collapsible section toggles (past/repeating)
	if (isCollapsibleSection(listItem.dataset.role)) {
		if (listItem.dataset.role === "past-events-container") {
			const clearBtn = target.closest(".clear-past-btn");
			if (clearBtn) {
				e.stopPropagation();
				handleClearPast(clearBtn as HTMLButtonElement);
				return;
			}
		}

		if (!target.closest(".expandedDetails")) {
			toggleSection(listItem);
		}
		return;
	}

	const url = decodeURIComponent(listItem.dataset.url || "");

	if (target.closest(".delete-btn")) {
		if (listItem.dataset.id) emit("deleteEntry", listItem.dataset.id);
		if (listItem.classList.contains("modal-card")) {
			const dialogs = getDialogs();
			if (dialogs.eventPopover)
				(dialogs.eventPopover as HTMLDialogElement).close();
		}
		return;
	}
	if (target.closest(".photo-link-text, .preview-btn")) {
		const imgUrl = listItem.dataset.imageUrl;
		if (imgUrl) {
			const { dialog, img, eventPopover } = getDialogs();
			showImagePreview(
				imgUrl,
				listItem.querySelector('[data-field="title"]')?.textContent ||
					undefined,
				dialog,
				img,
				eventPopover,
			);
		}
		return;
	}
	if (target.closest(".edit-mode-btn")) {
		handleEditMode(listItem, url, { emit, refreshList });
		return;
	}
	if (target.closest(".cancel-edit")) {
		restoreFields(listItem);
		return;
	}
	if (
		listItem.querySelector(":scope > div:first-child")?.contains(target) &&
		!target.closest("button, a, input, textarea")
	) {
		e.stopPropagation();
		// In the mobile modal, tapping the header closes the dialog
		if (listItem.classList.contains("modal-card")) {
			const dialogs = getDialogs();
			if (dialogs.eventPopover) (dialogs.eventPopover as any).close();
			return;
		}
		toggleItemExpansion(listItem);
	}
};

export const updateFavicon = (): void => {
	const day = dayjs().date();
	const link = document.querySelector("link[rel='icon']") as HTMLLinkElement;
	if (link) {
		const svg = `
			<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				<rect width="20" height="20" x="2" y="3" rx="2" fill="white"/>
				<path d="M7 1v4"/><path d="M17 1v4"/><path d="M2 9h20"/>
				<text x="11.5" y="17" dominant-baseline="middle" text-anchor="middle" font-size="12" font-family="sans-serif" fill="black" stroke="none" font-weight="bold">${day}</text>
			</svg>`.trim();
		link.href = `data:image/svg+xml;base64,${btoa(svg)}`;
	}
};

// --- Store Connection ---
onSet($localEntries, ({ newValue }) => renderList(newValue, true));
$hiddenSources.listen(() => renderList($localEntries.get()));
$dayFilter.listen(() => renderList($localEntries.get()));

// When the expanded event changes, update all card DOM elements to match.
onSet($expandedEventId, ({ newValue: expandedId }) => {
	document.querySelectorAll("li.event-card[data-id]").forEach((el) => {
		const card = el as HTMLElement;
		const shouldExpand = card.dataset.id === expandedId;
		setExpansionState(card, shouldExpand);
	});
});

export const closeImageDialog = (): void => {
	const { dialog, img } = getDialogs();
	if (!dialog || !img) return;
	dialog.classList.remove("loading");
	try {
		(dialog as any).hidePopover();
	} catch {
		// Fallback for older browsers or if it was a dialog
		if ((dialog as any).close) (dialog as any).close();
	}
	img.src = "";
};

// For backward compatibility (legacy UI object export)
export const UI = {
	renderList,
	initEventDelegation,
	updateFavicon,
	clearInput,
	on,
	emit,
	refreshList,
	closeImageDialog,
};
