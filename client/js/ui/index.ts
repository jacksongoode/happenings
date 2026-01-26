import { onSet } from "nanostores";
import { EVENT_CONSTANTS } from "../../../common/constants";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { API } from "../api";
import { handleDeleteById } from "../app";
import { initIcons } from "../icons";
import { $localEntries, setLocalEntries } from "../state";
import { handleEditMode, restoreFields, showImagePreview } from "./actions";
import { groupEntriesByDate, isInPast } from "./logic";
import {
	CardExpanded,
	CardHeader,
	PastEventsHeader,
	SectionDivider,
} from "./templates";

// --- Module State ---
let statusTimeout: NodeJS.Timeout | null = null;
const eventListeners = new Map<string, ((data: any) => void)[]>();
let focusPortal: HTMLElement | null = null;
let focusPortalContent: HTMLElement | null = null;
let imagePortal: HTMLElement | null = null;
let portalImagePreview: HTMLImageElement | null = null;

// --- Event Bus ---
export const on = (event: string, callback: (data: any) => void) => {
	if (!eventListeners.has(event)) eventListeners.set(event, []);
	eventListeners.get(event)?.push(callback);
};

export const emit = (event: string, data: any) => {
	eventListeners.get(event)?.forEach((callback) => {
		callback(data);
	});
};

const updateInertState = () => {
	const isFocusOpen = focusPortal?.matches(":popover-open");
	const isImageOpen = imagePortal?.matches(":popover-open");
	const anyOpen = isFocusOpen || isImageOpen;

	document.querySelectorAll("header, form, ul, #emptyState").forEach((el) => {
		if (anyOpen) el.setAttribute("inert", "");
		else el.removeAttribute("inert");
	});
};

const getPortals = () => {
	if (!focusPortal) {
		focusPortal = document.getElementById("focus-portal");
		focusPortalContent = document.getElementById("focus-portal-content");
		imagePortal = document.getElementById("image-portal");
		portalImagePreview = document.getElementById(
			"portal-image-preview",
		) as HTMLImageElement;

		// Cleanup listener for the portal
		focusPortal?.addEventListener("toggle", (e: any) => {
			updateInertState();
			if (e.newState === "closed") {
				if (focusPortalContent) focusPortalContent.innerHTML = "";
				// If we were editing, restore the original card
				const originalCard = document.querySelector(
					".event-card.expanded-in-portal",
				) as HTMLElement;
				if (originalCard) {
					originalCard.classList.remove("expanded-in-portal");
					originalCard.setAttribute("aria-expanded", "false");
					originalCard.focus();
				}
			}
		});

		// Image portal listeners
		imagePortal?.addEventListener("toggle", (e: any) => {
			updateInertState();
			if (e.newState === "closed") {
				if (focusPortal?.classList.contains("portal-image-only")) {
					focusPortal.classList.remove("portal-image-only");
					(focusPortal as any).hidePopover();
				}
			}
		});

		imagePortal
			?.querySelector(".image-dialog-close")
			?.addEventListener("click", (e) => {
				e.stopPropagation();
				closeImageDialog();
			});

		imagePortal?.addEventListener("click", (e) => {
			if (!(e.target as Element).closest("img")) {
				closeImageDialog();
			}
		});
	}
	return { focusPortal, focusPortalContent, imagePortal, portalImagePreview };
};

const setExpansionState = (item: HTMLElement, expand: boolean): void => {
	const isMobile = window.innerWidth < 640;
	const { focusPortal, focusPortalContent } = getPortals();

	if (isMobile && expand) {
		if (focusPortal && focusPortalContent) {
			// Mark the original card
			item.classList.add("expanded-in-portal");
			item.setAttribute("aria-expanded", "true");

			// Clone into portal
			const clone = item.cloneNode(true) as HTMLElement;
			clone.setAttribute("aria-expanded", "true");
			const details = clone.querySelector(".expandedDetails") as HTMLElement;
			if (details) details.classList.add("expanding");

			focusPortalContent.innerHTML = "";
			focusPortalContent.appendChild(clone);

			(focusPortal as any).showPopover();

			// Focus the portal for A11y
			requestAnimationFrame(() => {
				const firstFocusable = focusPortalContent.querySelector(
					'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
				) as HTMLElement;
				firstFocusable?.focus();
			});
		}
		return;
	}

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

const toggleItemExpansion = (listItem: HTMLElement): void => {
	const isCurrentlyVisible = listItem.getAttribute("aria-expanded") === "true";
	document
		.querySelectorAll('li[data-url][role="button"][aria-expanded="true"]')
		.forEach((li) => {
			if (li !== listItem) setExpansionState(li as HTMLElement, false);
		});
	setExpansionState(listItem, !isCurrentlyVisible);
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
				${CardExpanded(isLoading, url, details)}
			</div>
		</div>
	`;
};

export const updateEventCard = (
	li: HTMLElement,
	entry: LinkEntry,
): HTMLElement => {
	const details = entry.details || ({} as EntryDetails);
	if (details?.image) li.dataset.imageUrl = details.image;
	else delete li.dataset.imageUrl;

	// Only update innerHTML if we aren't in the middle of an edit
	if (!li.classList.contains("editing")) {
		li.innerHTML = getEventCardContent(entry);
	}

	return li;
};

export const renderEventCard = (entry: LinkEntry): HTMLElement => {
	const url = entry.url;
	if (!url) return document.createElement("li");

	const li = document.createElement("li");
	li.className = "event-card";
	li.dataset.url = encodeURIComponent(url);
	li.dataset.id = entry.id;
	li.tabIndex = 0;
	li.setAttribute("role", "button");
	li.setAttribute("aria-expanded", "false");

	return updateEventCard(li, entry);
};

const updateSectionChildren = (
	sectionEl: HTMLElement,
	sectionData: any,
	expandedUrls: Set<string>,
) => {
	const container =
		sectionEl.querySelector(".events-container") ||
		sectionEl.querySelector(".past-events-list");
	if (!container) return;

	const isPastSection = sectionData.type === "past";
	const newEntries = sectionData.data as LinkEntry[];
	const existingCardsMap = new Map<string, HTMLElement>();
	container.querySelectorAll("li.event-card[data-id]").forEach((card) => {
		const htmlCard = card as HTMLElement;
		if (htmlCard.dataset.id)
			existingCardsMap.set(htmlCard.dataset.id, htmlCard);
	});

	const newCardElements = newEntries.map((entry) => {
		let cardEl = existingCardsMap.get(entry.id);
		if (cardEl) {
			existingCardsMap.delete(entry.id);
			updateEventCard(cardEl, entry);
		} else {
			cardEl = renderEventCard(entry);
			if (entry.url && expandedUrls.has(entry.url))
				setExpansionState(cardEl, true);
		}
		return cardEl;
	});

	existingCardsMap.forEach((card) => {
		card.remove();
	});

	newCardElements.forEach((cardEl, index) => {
		if (cardEl && container.children[index] !== cardEl)
			container.insertBefore(cardEl, container.children[index] || null);
	});

	if (isPastSection) {
		const countEl = sectionEl.querySelector("h3");
		if (countEl) countEl.textContent = `Past Events (${newEntries.length})`;
	}
};

const createSection = (
	sectionId: string,
	label: string,
	entries: LinkEntry[],
	dateObj: Date | null,
	expandedUrls: Set<string>,
): HTMLElement => {
	const section = document.createElement("li");
	section.className = "day-section";
	section.dataset.sectionId = sectionId;

	const dateLabel = dateObj
		? dateObj.toLocaleDateString(undefined, {
				weekday: "long",
				month: "long",
				day: "numeric",
				year:
					dateObj.getFullYear() !== new Date().getFullYear()
						? "numeric"
						: undefined,
			})
		: label;

	section.innerHTML = `
		${SectionDivider(dateLabel)}
		<ul class="events-container space-y-3"></ul>
	`;

	const container = section.querySelector(".events-container");
	if (container) {
		entries.forEach((entry) => {
			const card = renderEventCard(entry);
			container.appendChild(card);
			if (entry.url && expandedUrls.has(entry.url))
				setExpansionState(card, true);
		});
	}
	return section;
};

const setupPastEventsHandlers = (sectionLi: HTMLElement) => {
	const toggleButton = sectionLi.querySelector(".toggle-indicator");
	const toggleSection = () => {
		const isExpanding = sectionLi.getAttribute("aria-expanded") !== "true";
		setExpansionState(sectionLi, isExpanding);
		if (toggleButton) toggleButton.classList.toggle("rotate-90", isExpanding);
	};

	toggleButton?.addEventListener("click", (e) => {
		e.stopPropagation();
		toggleSection();
	});
	sectionLi.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		const closestCard = target.closest(".event-card");
		if (closestCard && closestCard !== sectionLi) return;
		if (!target.closest("button") && !target.closest(".expandedDetails"))
			toggleSection();
	});

	sectionLi.addEventListener("keydown", (e) => {
		if ((e.key === "Enter" || e.key === " ") && e.target === sectionLi) {
			e.preventDefault();
			toggleSection();
		}
	});

	sectionLi
		.querySelector(".clear-past-btn")
		?.addEventListener("click", async (e) => {
			e.stopPropagation();
			const btn = e.currentTarget as HTMLButtonElement;
			const pastIds = $localEntries
				.get()
				.filter((entry) => entry.details?.date && isInPast(entry.details.date))
				.map((e) => e.id)
				.filter(Boolean) as string[];
			if (
				pastIds.length === 0 ||
				!confirm(`Delete all ${pastIds.length} past events?`)
			)
				return;

			btn.disabled = true;
			btn.textContent = "Clearing...";
			try {
				await API.delete(pastIds);
				emit("statusUpdate", {
					message: `Deleted ${pastIds.length} past event(s)`,
				});
				const deletedSet = new Set(pastIds);
				setLocalEntries(
					$localEntries.get().filter((e) => !e.id || !deletedSet.has(e.id)),
				);
			} catch (_error) {
				emit("statusUpdate", {
					message: "Error deleting past events",
					isError: true,
				});
				refreshList();
			} finally {
				btn.disabled = false;
				btn.textContent = "Clear All";
			}
		});
};

export const createPastEventsSection = (
	pastEvents: LinkEntry[],
	expandedUrls: Set<string>,
	isExpanded: boolean,
): HTMLElement => {
	const sectionLi = document.createElement("li");
	sectionLi.className = "event-card";
	sectionLi.tabIndex = 0;
	sectionLi.setAttribute("role", "button");
	sectionLi.setAttribute("aria-expanded", String(isExpanded));
	sectionLi.dataset.role = "past-events-container";
	sectionLi.dataset.sectionId = "past-events";

	sectionLi.innerHTML = `
		${PastEventsHeader(pastEvents.length, isExpanded)}
		<div class="expandedDetails bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700 ${isExpanded ? "expanding" : ""}">
			<div class="expandedDetails-content"><ul class="past-events-list space-y-3 px-2 py-4 max-h-[1000px] overflow-y-auto"></ul></div>
		</div>
	`;

	const innerUl = sectionLi.querySelector(".past-events-list");
	if (innerUl) {
		pastEvents.forEach((entry) => {
			const card = renderEventCard(entry);
			innerUl.appendChild(card);
			if (entry.url && expandedUrls.has(entry.url))
				setExpansionState(card, true);
		});
	}

	setupPastEventsHandlers(sectionLi);
	return sectionLi;
};

// --- API & State Actions ---
export const clearInput = (): void => {
	const linkInput = document.getElementById(
		"linkInput",
	) as HTMLInputElement | null;
	if (linkInput) linkInput.value = "";
};

export const refreshList = async (): Promise<void> => {
	try {
		const { initializeData } = await import("../app");
		await initializeData();
	} catch (_error) {
		emit("statusUpdate", {
			message: "Failed to refresh event list",
			isError: true,
		});
	}
};

// --- Orchestration ---
export const renderList = (entries: LinkEntry[]): void => {
	const list = document.getElementById("linkList");
	if (!list) return;

	// 1. Preserve State
	const expandedUrls = new Set<string>();
	list.querySelectorAll('li[data-url][aria-expanded="true"]').forEach((el) => {
		const url = (el as HTMLElement).dataset.url;
		if (url) expandedUrls.add(decodeURIComponent(url));
	});

	const wasPastExpanded =
		list
			.querySelector('li[data-role="past-events-container"]')
			?.getAttribute("aria-expanded") === "true";

	// 2. Categorize & Sort
	const loading: LinkEntry[] = [];
	const failed: LinkEntry[] = [];
	const undated: LinkEntry[] = [];
	const future: LinkEntry[] = [];
	const past: LinkEntry[] = [];

	entries.forEach((e) => {
		if (!e.details) {
			loading.push(e);
		} else {
			const d = e.details;
			if (d.title === EVENT_CONSTANTS.TITLE_UNABLE_TO_PARSE) {
				failed.push(e);
				return;
			}

			const isTBD = !d.date || d.date === EVENT_CONSTANTS.DATE_TBD;
			if (isTBD) {
				undated.push(e);
			} else {
				const dateToCheck = d.endDate || d.startDate || d.date;
				if (isInPast(dateToCheck)) past.push(e);
				else future.push(e);
			}
		}
	});

	const sortFn = (a: LinkEntry, b: LinkEntry) =>
		(a.details?.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE).localeCompare(
			b.details?.sortDateTime || EVENT_CONSTANTS.FALLBACK_DATE,
		);

	past.sort(sortFn);
	future.sort(sortFn);

	// 3. Section Config
	const sections: {
		id: string;
		type: "past" | "loading" | "failed" | "undated" | "future";
		data: LinkEntry[];
		label: string;
		date?: Date;
	}[] = [];
	if (past.length > 0)
		sections.push({
			id: "past-events",
			type: "past",
			data: past,
			label: "Past Events",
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
			id: `date-${g.date.toISOString().split("T")[0]}`,
			type: "future",
			data: g.entries,
			label: "",
			date: g.date,
		});
	});

	// 4. Render
	const existing = new Map<string, HTMLElement>();
	list.querySelectorAll("[data-section-id]").forEach((el) => {
		const sid = (el as HTMLElement).dataset.sectionId;
		if (sid) existing.set(sid, el as HTMLElement);
	});

	const newEls = sections.map((s) => {
		let el = existing.get(s.id);
		if (el) {
			updateSectionChildren(el, s, expandedUrls);
			existing.delete(s.id);
		} else {
			el =
				s.type === "past"
					? createPastEventsSection(s.data, expandedUrls, wasPastExpanded)
					: createSection(s.id, s.label, s.data, s.date || null, expandedUrls);
		}
		return el;
	});

	existing.forEach((el) => {
		el.remove();
	});
	newEls.forEach((el, i) => {
		if (el && list.children[i] !== el)
			list.insertBefore(el, list.children[i] || null);
	});

	// 5. Restore Expansion
	if (wasPastExpanded) {
		const pastEl = list.querySelector('li[data-role="past-events-container"]');
		if (pastEl?.getAttribute("aria-expanded") === "false")
			setExpansionState(pastEl as HTMLElement, true);
	}

	requestAnimationFrame(() => {
		list.classList.toggle("list-visible", entries.length > 0);
		initIcons(list);
	});
};

// --- Portal Event Delegation ---
const initPortalDelegation = () => {
	const { focusPortalContent } = getPortals();
	focusPortalContent?.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		const listItem = target.closest(".event-card") as HTMLElement | null;
		if (!listItem) return;

		const url = decodeURIComponent(listItem.dataset.url || "");

		if (target.closest(".delete-btn")) {
			if (listItem.dataset.id) handleDeleteById(listItem.dataset.id);
			(focusPortal as any)?.hidePopover();
			return;
		}
		if (target.closest(".photo-link-text, .preview-btn")) {
			const imgUrl = listItem.dataset.imageUrl;
			if (imgUrl) {
				const { imagePortal, portalImagePreview } = getPortals();
				showImagePreview(
					imgUrl,
					listItem.querySelector('[data-field="title"]')?.textContent ||
						undefined,
					imagePortal,
					portalImagePreview,
				);
			}
			return;
		}
		if (target.closest(".edit-mode-btn")) {
			handleEditMode(listItem, url, {
				emit: (event: string, data: any) => {
					emit(event, data);
				},
				refreshList,
			});
			return;
		}
		if (target.closest(".cancel-edit")) {
			restoreFields(listItem);
			return;
		}
	});
};

export const initEventDelegation = (): void => {
	initPortalDelegation();
	on("deleteEntry", (id: string) => {
		const element = document.querySelector(
			`li.event-card[data-id="${id}"]`,
		) as HTMLElement | null;
		if (element) {
			element.classList.add("animate-fade-out");
			setTimeout(
				() => setLocalEntries($localEntries.get().filter((e) => e.id !== id)),
				150,
			);
		} else {
			setLocalEntries($localEntries.get().filter((e) => e.id !== id));
		}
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

	on("entryAdded", (id: string) => {
		requestAnimationFrame(() =>
			document
				.querySelector(`li.event-card[data-id="${id}"]`)
				?.classList.add("animate-fade-in"),
		);
	});

	on("statusUpdate", (data: { message: string; isError?: boolean }) => {
		const statusBar = document.getElementById("statusBar");
		if (!statusBar) return;
		clearTimeout(statusTimeout as NodeJS.Timeout);
		statusBar.innerHTML = `
			<div class="flex items-center gap-3">
				<i data-lucide="info"></i>
				<span>${data.message}</span>
			</div>
		`.trim();
		initIcons(statusBar);
		statusBar.classList.toggle("error", data.isError || false);
		statusBar.classList.add("visible");
		statusTimeout = setTimeout(
			() => statusBar.classList.remove("visible"),
			3000,
		);
	});

	document.getElementById("linkList")?.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		const listItem = target.closest(
			'li[data-url][tabindex="0"]',
		) as HTMLElement | null;
		if (!listItem) return;
		const url = decodeURIComponent(listItem.dataset.url || "");

		if (target.closest(".delete-btn")) {
			if (listItem.dataset.id) handleDeleteById(listItem.dataset.id);
			return;
		}
		if (target.closest(".photo-link-text, .preview-btn")) {
			const imgUrl = listItem.dataset.imageUrl;
			if (imgUrl) {
				const { imagePortal, portalImagePreview } = getPortals();
				showImagePreview(
					imgUrl,
					listItem.querySelector('[data-field="title"]')?.textContent ||
						undefined,
					imagePortal,
					portalImagePreview,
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
			toggleItemExpansion(listItem);
		}
	});

	document.getElementById("linkList")?.addEventListener("keydown", (e) => {
		if (
			(e.key === "Enter" || e.key === " ") &&
			(e.target as HTMLElement).matches('li[data-url][tabindex="0"]')
		) {
			e.preventDefault();
			toggleItemExpansion(e.target as HTMLElement);
		}
	});
};

export const updateFavicon = (): void => {
	const day = new Date().getDate();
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
onSet($localEntries, ({ newValue }) => renderList(newValue));

export const closeImageDialog = (): void => {
	const { imagePortal, portalImagePreview } = getPortals();
	if (!imagePortal || !portalImagePreview) return;
	(imagePortal as any).hidePopover();
	portalImagePreview.src = "";
};

// For backward compatibility (legacy UI object export)
export const UI = {
	renderList,
	initEventDelegation,
	updateFavicon,
	clearInput,
	renderEventCard,
	createPastEventsSection,
	on,
	emit,
	refreshList,
	closeImageDialog,
};
