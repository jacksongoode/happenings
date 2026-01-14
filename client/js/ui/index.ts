import { onSet } from "nanostores";
import { EVENT_CONSTANTS } from "../../../common/constants";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { API } from "../api";
import { handleDeleteById } from "../app";
import { initIcons } from "../icons";
import { $localEntries, setLocalEntries } from "../state";
import { handleEditMode, restoreFields, showImagePreview } from "./actions";
import { groupEntriesByDate, isInPast, sortEntries } from "./logic";
import { CardExpanded, CardHeader, PastEventsHeader } from "./templates";

const _createCalendarSvg = (day: number): string =>
	`
	<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		<rect width="20" height="20" x="2" y="3" rx="2" fill="white"/>
		<path d="M7 1v4"/>
		<path d="M17 1v4"/>
		<path d="M2 9h20"/>
		<text x="11.5" y="17" dominant-baseline="middle" text-anchor="middle" font-size="12" font-family="sans-serif" fill="black" stroke="none" font-weight="bold">${day}</text>
	</svg>
`.trim();

// --- Module State ---
let statusTimeout: NodeJS.Timeout | null = null;
const eventListeners = new Map<string, ((data: any) => void)[]>();
let imageDialog: HTMLDialogElement | null = null;
let imageDialogImg: HTMLImageElement | null = null;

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

// --- DOM Helpers ---
const getDialogs = () => {
	if (!imageDialog) {
		imageDialog = document.querySelector(".image-dialog");
		imageDialogImg = document.querySelector(".image-dialog img");
	}
	return { dialog: imageDialog, img: imageDialogImg };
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
export const renderEventCard = (entry: LinkEntry): HTMLElement => {
	const url = entry.url;
	if (!url) return document.createElement("li");

	const details = entry.details || ({} as EntryDetails);
	const isLoading = !entry.details;

	const li = document.createElement("li");
	li.className = "event-card";
	li.dataset.url = encodeURIComponent(url);
	li.dataset.id = entry.id;
	li.tabIndex = 0;
	li.setAttribute("role", "button");
	li.setAttribute("aria-expanded", "false");

	if (details?.image) li.dataset.imageUrl = details.image;

	li.innerHTML = `
		${CardHeader(entry, isLoading, url, details)}
		<div class="expandedDetails bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700">
			<div class="expandedDetails-content">
				${CardExpanded(isLoading, url, details)}
			</div>
		</div>
	`;

	return li;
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
	title: string,
	entries: LinkEntry[],
	dateObj: Date | null,
	expandedUrls: Set<string> | null,
): HTMLElement => {
	const section = document.createElement("li");
	section.className = "day-section";
	section.dataset.sectionId = dateObj
		? `date-${dateObj.toISOString().split("T")[0]}`
		: title === "Fetching details"
			? "undated"
			: "unknown";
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
		: title;

	section.innerHTML = `
		<div class="flex items-center my-6">
			<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
			<span class="mx-4 text-xs text-neutral-500 dark:text-neutral-400 select-none">${dateLabel}</span>
			<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
		</div>
		<ul class="events-container space-y-3"></ul>
	`;

	const container = section.querySelector(".events-container");
	if (container) {
		entries.forEach((entry) => {
			const card = renderEventCard(entry);
			container.appendChild(card);
			if (entry.url && expandedUrls?.has(entry.url))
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

	const expandedUrls = new Set<string>();
	document
		.querySelectorAll('li[data-url][role="button"][aria-expanded="true"]')
		.forEach((expandedLi) => {
			const listItem = expandedLi as HTMLElement;
			if (listItem?.dataset.url) {
				expandedUrls.add(decodeURIComponent(listItem.dataset.url));
			}
		});

	const wasPastEventsExpanded =
		list
			.querySelector('li[data-role="past-events-container"]')
			?.getAttribute("aria-expanded") === "true";

	const datedEntries = entries.filter(
		(e) => e.details?.date && e.details.date !== EVENT_CONSTANTS.DATE_TBD,
	);
	const undatedEntries = entries.filter(
		(e) => !e.details?.date || e.details.date === EVENT_CONSTANTS.DATE_TBD,
	);

	const sortedDated = sortEntries(datedEntries);
	const pastEvents = sortedDated.filter((e) => {
		const dateToCheck =
			e.details?.endDate || e.details?.startDate || e.details?.date;
		return dateToCheck && isInPast(dateToCheck);
	});
	const futureEvents = sortedDated.filter((e) => {
		const dateToCheck =
			e.details?.endDate || e.details?.startDate || e.details?.date;
		return !dateToCheck || !isInPast(dateToCheck);
	});

	const futureGroups = groupEntriesByDate(futureEvents);

	const newSectionsData: any[] = [];
	if (pastEvents.length > 0)
		newSectionsData.push({ id: "past-events", data: pastEvents, type: "past" });
	if (undatedEntries.length > 0)
		newSectionsData.push({
			id: "undated",
			data: undatedEntries,
			type: "undated",
		});
	futureGroups.forEach((group) => {
		newSectionsData.push({
			id: `date-${group.date.toISOString().split("T")[0]}`,
			data: group.entries,
			date: group.date,
			type: "future",
		});
	});

	const existingSectionsMap = new Map<string, HTMLElement>();
	list.querySelectorAll("[data-section-id]").forEach((el) => {
		const htmlEl = el as HTMLElement;
		if (htmlEl.dataset.sectionId)
			existingSectionsMap.set(htmlEl.dataset.sectionId, htmlEl);
	});

	const newSectionElements = newSectionsData.map((sectionData) => {
		let sectionEl = existingSectionsMap.get(sectionData.id);
		if (sectionEl) {
			updateSectionChildren(sectionEl, sectionData, expandedUrls);
			existingSectionsMap.delete(sectionData.id);
		} else {
			if (sectionData.type === "past") {
				sectionEl = createPastEventsSection(
					sectionData.data,
					expandedUrls,
					wasPastEventsExpanded,
				);
			} else if (sectionData.type === "undated") {
				sectionEl = createSection(
					"Fetching details",
					sectionData.data,
					null,
					expandedUrls,
				);
			} else {
				sectionEl = createSection(
					"",
					sectionData.data,
					sectionData.date,
					expandedUrls,
				);
			}
		}
		return sectionEl;
	});

	existingSectionsMap.forEach((el) => {
		el.remove();
	});

	newSectionElements.forEach((el, index) => {
		if (el && list.children[index] !== el)
			list.insertBefore(el, list.children[index] || null);
	});

	const newPastEventsContainer = list.querySelector(
		'li[data-role="past-events-container"]',
	) as HTMLElement | null;
	if (
		newPastEventsContainer &&
		wasPastEventsExpanded &&
		newPastEventsContainer.getAttribute("aria-expanded") === "false"
	) {
		requestAnimationFrame(() => {
			const details = newPastEventsContainer.querySelector(
				".expandedDetails",
			) as HTMLElement | null;
			if (details) {
				details.style.transition = "none";
				setExpansionState(newPastEventsContainer, true);
				requestAnimationFrame(() => {
					details.style.transition = "";
				});
			}
		});
	}

	requestAnimationFrame(() => {
		list.classList.toggle("list-visible", entries.length > 0);
	});
	initIcons(list);
};

export const initEventDelegation = (): void => {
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
				const { dialog, img } = getDialogs();
				showImagePreview(
					imgUrl,
					listItem.querySelector('[data-field="title"]')?.textContent ||
						undefined,
					dialog,
					img,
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
	if (!imageDialog || !imageDialogImg) return;
	imageDialog.classList.remove("loading");
	imageDialog.close();
	imageDialogImg.src = "";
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
