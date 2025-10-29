import { onSet } from "nanostores";
import type { EntryDetails, LinkEntry } from "../../common/types";
import { API } from "./api";
import { handleDeleteById } from "./app";
import { $localEntries, setLocalEntries } from "./state";
import { getFavicon } from "./utils";

const createCalendarSvg = (day: number): string =>
	`
	<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		<rect width="20" height="20" x="2" y="3" rx="2" fill="white"/>
		<path d="M7 1v4"/>
		<path d="M17 1v4"/>
		<path d="M2 9h20"/>
		<text x="11.5" y="17" dominant-baseline="middle" text-anchor="middle" font-size="12" font-family="sans-serif" fill="black" stroke="none" font-weight="bold">${day}</text>
	</svg>
`.trim();

/**
 * Creates a Date object from a date string for sorting and comparison
 * @param {string | undefined} dateStr - The date string to parse
 * @returns {Date} Date object representing the event date
 */
/**
 * Tries to parse a date string into a Date object.
 * @param {string | undefined} dateString - The date string to parse.
 * @returns {Date | undefined} The parsed Date object, or undefined if invalid.
 */
function tryParseDate(dateString: string | undefined): Date | undefined {
	if (!dateString) {
		return undefined;
	}
	const date = new Date(dateString.trim());
	return !Number.isNaN(date.getTime()) ? date : undefined;
}

/**
 * Creates a local Date object from a date string for sorting and comparison.
 * @param {string | undefined} dateStr - The date string to parse.
 * @returns {Date} Date object representing the event date.
 */
function createLocalDate(dateStr: string | undefined): Date {
	const today = new Date();
	today.setHours(0, 0, 0, 0);

	if (!dateStr) {
		return new Date(9999, 11, 31);
	}

	if (dateStr.includes(",")) {
		if (dateStr.includes(" - ")) {
			const parts = dateStr.split(" - ");
			const startDate = tryParseDate(parts[0]);
			const endDate = tryParseDate(parts[1]);

			if (startDate && startDate.getTime() >= today.getTime()) {
				return startDate;
			}
			if (endDate) {
				return endDate;
			}
		} else {
			const parsedDate = tryParseDate(dateStr);
			if (parsedDate) {
				return parsedDate;
			}
		}
	} else if (dateStr?.includes("-") && dateStr.split("-").length === 3) {
		const [year, month, day] = dateStr.split("-").map(Number);
		if (!Number.isNaN(year) && !Number.isNaN(month) && !Number.isNaN(day)) {
			return new Date(year, month - 1, day);
		}
	} else {
		const parsedDate = tryParseDate(dateStr);
		if (parsedDate) {
			return parsedDate;
		}
	}

	return new Date(9999, 11, 31);
}

/**
 * Checks if an event date is in the past
 * @param {string | undefined} dateStr - The date string to check
 * @returns {boolean} True if the date is in the past
 */
function isInPast(dateStr: string | undefined): boolean {
	if (!dateStr || dateStr === "Date TBD") return false;
	const eventDate = createLocalDate(dateStr);
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	return (
		!Number.isNaN(eventDate.getTime()) && eventDate.getTime() < today.getTime()
	);
}

/**
 * UI management object.
 */
const UI = {
	_statusTimeout: null as NodeJS.Timeout | null,
	_events: new Map<string, ((data: any) => void)[]>(),

	/**
	 * Register an event listener.
	 * @param {string} event - The event name.
	 * @param {(data: any) => void} callback - The callback function.
	 */
	on(event: string, callback: (data: any) => void) {
		if (!this._events.has(event)) {
			this._events.set(event, []);
		}
		this._events.get(event)?.push(callback);
	},

	/**
	 * Emit an event.
	 * @param {string} event - The event name.
	 * @param {any} data - The data to pass to listeners.
	 */
	emit(event: string, data: any) {
		this._events.get(event)?.forEach((callback) => callback(data));
	},

	/**
	 * Renders a single event card
	 * @param {LinkEntry} entry - The event entry data
	 * @param {boolean} isPast - Whether this is a past event
	 * @returns {HTMLElement} The rendered event card element
	 */
	renderEventCard(entry: LinkEntry, isPast = false): HTMLElement {
		const url = entry.url;
		if (!url) return document.createElement("li");

		const faviconUrl = getFavicon(url);
		const details = entry.details || {};
		const isLoading = !entry.details;

		const isPastEvent = !isLoading && isPast;

		const li = document.createElement("li");
		li.className = `event-card ${isPastEvent ? "past-event" : ""}`;
		li.dataset.url = encodeURIComponent(url);
		li.dataset.id = entry.id;
		li.tabIndex = 0;
		li.setAttribute("role", "button");
		li.setAttribute("aria-expanded", "false");

		if (details?.image) {
			li.dataset.imageUrl = details.image;
		}

		const placeholderClass = "loading-placeholder";

		li.innerHTML = `
			<div class="flex justify-between items-center p-4 cursor-pointer">
				<div class="flex items-center gap-4 min-w-0">
					${
						isLoading && entry.tempPreviewUrl
							? `<div class="favicon-container w-6 h-6 shrink-0">
									<img src="${entry.tempPreviewUrl}" alt="Uploading..." class="w-full h-full rounded-sm object-contain event-favicon">
								 </div>`
							: url.includes("/images/")
								? `<span class="w-6 h-6 flex items-center justify-center text-lg shrink-0" aria-hidden="true">🖼️</span>`
								: faviconUrl
									? `<div class="favicon-container w-6 h-6 shrink-0">
											<div class="w-full h-full ${placeholderClass} favicon-placeholder"></div>
											<img src="${faviconUrl}" alt="" class="w-full h-full rounded-sm object-contain event-favicon" style="display:none;"
												 onload="this.style.display=''; const placeholder = this.previousElementSibling; if (placeholder) placeholder.style.display='none';"
												 onerror="const placeholder = this.previousElementSibling; if (placeholder) placeholder.style.display='none'; this.style.display='none';">
										 </div>`
									: `<div class="w-6 h-6 shrink-0 ${placeholderClass}"></div>`
					}
					<div class="min-w-0">
						<h3 class="text-sm truncate">
							${
								isLoading
									? `<div class="h-5 w-48 ${placeholderClass}"></div>`
									: url.startsWith("photo://")
										? `<a href="#" class="photo-link-text hover:underline" aria-label="Preview photo">${details.title || url}</a>`
										: `<span class="editable" data-field="title">${details.title || new URL(url).hostname}</span>`
							}
						</h3>
						<div class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
							${
								isLoading
									? `<div class="h-4 w-32 ${placeholderClass}"></div>`
									: `${details.date !== "Date TBD" ? `<span>${details.date}</span> • ` : ""}
									${details.time !== "No specific time" ? `<span>${details.time}</span> • ` : ""}
									<span>${details.location_title || details.location?.split(",")[0] || "Location TBD"}</span>`
							}
						</div>
					</div>
				</div>
				<div class="flex items-center gap-2 ml-4">
					${
						details.image && !isLoading
							? `
					<button
						class="preview-btn icon-button"
						style="cursor:pointer;"
						aria-label="Preview image"
					>
						<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-image-icon lucide-image"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
					</button>`
							: ""
					}
					${
						!isLoading
							? `
					<button
						class="delete-btn icon-button"
						style="cursor:pointer;"
						aria-label="Delete event"
						data-id="${entry.id}"
					>
						<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-trash-icon lucide-trash"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
					</button>`
							: ""
					}
				</div>
			</div>
			<div class="expandedDetails bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700">
				${
					!isLoading
						? `
					<div class="p-4 space-y-3">
						${this._renderDetailRow(details, "date", "Date")}
						${this._renderDetailRow(details, "time", "Time")}
						${this._renderDetailRow(details, "location", "Location")}
						${this._renderDetailRow(details, "price", "Price")}
						${this._renderDetailRow(details, "organizer", "Organizer")}
						${this._renderDetailRow(details, "description", "Details")}

						<div class="details-grid">
							<span class="details-label">Site</span>
							<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline break-all">${url}</a>
						</div>
						<div class="flex justify-end">
							<button class="edit-mode-btn">
								Edit
							</button>
						</div>
					</div>
				`
						: `
					<div class="p-4 space-y-4">
						<div class="h-4 w-3/4 ${placeholderClass}"></div>
						<div class="h-4 w-1/2 ${placeholderClass}"></div>
					</div>
				`
				}
			</div>
		`;

		return li;
	},

	/**
	 * Renders a single detail row for the expanded view.
	 * @param {EntryDetails | null} details - The details object (can be null).
	 * @param {keyof EntryDetails} field - The specific field key.
	 * @param {string} label - The display label for the field.
	 * @returns {string} HTML string for the detail row, or empty string if field is missing or details are null.
	 */
	_renderDetailRow(
		details: EntryDetails | null,
		field: keyof EntryDetails,
		label: string,
	): string {
		// Early return if details are null or the specific field value is missing/falsy
		const value = details?.[field];
		if (!details || !value) return "";

		let valueHtml: string;
		// Special case for location to include map link if available
		if (field === "location" && details.mapLink) {
			const displayText = details.location_title || value;
			valueHtml = `<a href="${details.mapLink}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline editable" data-field="location">${displayText}</a>`;
		} else {
			// Ensure the field name is correctly passed to data-field
			valueHtml = `<span class="editable" data-field="${field}">${value}</span>`;
		}

		return `
		  <div class="details-grid">
			<span class="details-label">${label}</span>
			${valueHtml}
		  </div>
		`;
	},

	/**
	 * Sets the visual and ARIA state for card expansion
	 * @param {HTMLElement} item - The element to update
	 * @param {boolean} expand - Whether to expand or collapse
	 * @returns {void}
	 */
	_setExpansionState(item: HTMLElement, expand: boolean): void {
		const details = item.querySelector(".expandedDetails") as HTMLElement;
		if (!details) return;

		if (expand) {
			details.style.maxHeight = `${details.scrollHeight}px`;
			details.classList.add("expanding");
			item.setAttribute("aria-expanded", "true");

			// Set to none after transition for natural wrapping
			const setFlexible = () => {
				if (details.classList.contains("expanding")) {
					details.style.maxHeight = "none";
				}
			};
			details.addEventListener("transitionend", setFlexible, { once: true });
		} else {
			// Fix height before collapsing if currently flexible
			if (details.style.maxHeight === "none") {
				details.style.maxHeight = `${details.scrollHeight}px`;
				// Force reflow
				details.offsetHeight;
			}
			details.style.maxHeight = "0";
			details.classList.remove("expanding");
			item.setAttribute("aria-expanded", "false");
			if (item.classList.contains("editing")) {
				this._restoreFields(item);
			}
		}
	},

	/**
	 * Renders the list of events in the UI.
	 * This function is called automatically when the $localEntries store changes.
	 * @param {LinkEntry[]} entries - The entries to display
	 * @returns {void}
	 */
	renderList(entries: LinkEntry[]): void {
		const list = document.getElementById("linkList");
		if (!list) return;

		const expandedUrls = new Set<string>();
		document
			.querySelectorAll('li[data-url][role="button"][aria-expanded="true"]')
			.forEach((expandedLi) => {
				const listItem = expandedLi as HTMLElement;
				if (listItem?.dataset.url) {
					const decodedUrl = decodeURIComponent(listItem.dataset.url);
					expandedUrls.add(decodedUrl);
				}
			});

		const wasPastEventsExpanded =
			list
				.querySelector('li[data-role="past-events-container"]')
				?.getAttribute("aria-expanded") === "true";

		const datedEntries: LinkEntry[] = [];
		const undatedEntries: LinkEntry[] = [];
		entries.forEach((entry) => {
			if (entry.details?.date && entry.details.date !== "Date TBD") {
				datedEntries.push(entry);
			} else {
				undatedEntries.unshift(entry);
			}
		});

		datedEntries.sort((a, b) => {
			if (!a.details?.date || a.details.date === "Date TBD") return 1;
			if (!b.details?.date || b.details.date === "Date TBD") return -1;

			const dateA = createLocalDate(a.details.date);
			const dateB = createLocalDate(b.details.date);

			if (Number.isNaN(dateA.getTime())) return 1;
			if (Number.isNaN(dateB.getTime())) return -1;

			return dateA.getTime() - dateB.getTime();
		});

		const pastEvents: LinkEntry[] = [];
		const futureEvents: LinkEntry[] = [];
		datedEntries.forEach((entry) => {
			if (entry.details?.date && isInPast(entry.details.date)) {
				pastEvents.push(entry);
			} else {
				futureEvents.push(entry);
			}
		});

		type DateGroup = { date: Date; entries: LinkEntry[]; dateStr: string };
		const groupEntries = (entriesToGroup: LinkEntry[]): DateGroup[] => {
			const groups: DateGroup[] = [];
			let currentDate: string | null = null;
			let currentGroup: DateGroup | null = null;

			entriesToGroup.forEach((entry) => {
				if (!entry.details?.date || entry.details.date === "Date TBD") return;
				const eventDate = createLocalDate(entry.details.date);
				if (Number.isNaN(eventDate.getTime())) return;
				const dateStr = eventDate.toDateString();
				if (dateStr !== currentDate) {
					currentGroup = { date: eventDate, entries: [], dateStr };
					groups.push(currentGroup);
					currentDate = dateStr;
				}
				currentGroup?.entries.push(entry);
			});
			return groups;
		};
		const futureGroups = groupEntries(futureEvents);

		const newSectionsData = [];
		if (pastEvents.length > 0) {
			newSectionsData.push({
				id: "past-events",
				data: pastEvents,
				type: "past",
			});
		}
		if (undatedEntries.length > 0) {
			newSectionsData.push({
				id: "undated",
				data: undatedEntries,
				type: "undated",
			});
		}
		futureGroups.forEach((group) => {
			const id = `date-${group.date.toISOString().split("T")[0]}`;
			newSectionsData.push({
				id,
				data: group.entries,
				date: group.date,
				type: "future",
			});
		});

		const existingSectionsMap = new Map<string, HTMLElement>();
		list.querySelectorAll("[data-section-id]").forEach((el) => {
			const htmlEl = el as HTMLElement;
			if (htmlEl.dataset.sectionId) {
				existingSectionsMap.set(htmlEl.dataset.sectionId, htmlEl);
			}
		});

		const newSectionElements = newSectionsData.map((sectionData) => {
			let sectionEl = existingSectionsMap.get(sectionData.id);
			if (sectionEl) {
				this._updateSectionChildren(sectionEl, sectionData, expandedUrls);
				existingSectionsMap.delete(sectionData.id);
			} else {
				sectionEl = this._createSectionEl(
					sectionData,
					expandedUrls,
					wasPastEventsExpanded,
				);
			}
			return sectionEl;
		});

		existingSectionsMap.forEach((el) => el.remove());

		newSectionElements.forEach((el, index) => {
			if (list.children[index] !== el) {
				list.insertBefore(el, list.children[index] || null);
			}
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
					this._setExpansionState(newPastEventsContainer, true);
					requestAnimationFrame(() => {
						details.style.transition = "";
					});
				}
			});
		}

		requestAnimationFrame(() => {
			list.classList.toggle("list-visible", entries.length > 0);
		});
	},

	_createSectionEl(
		sectionData: any,
		expandedUrls: Set<string>,
		wasPastEventsExpanded: boolean,
	): HTMLElement {
		if (sectionData.type === "past") {
			return this.createPastEventsSection(
				sectionData.data,
				expandedUrls,
				wasPastEventsExpanded,
			);
		}
		if (sectionData.type === "undated") {
			return this._createSection(
				"Fetching details",
				sectionData.data,
				null,
				expandedUrls,
			);
		}
		// future
		return this._createSection(
			"",
			sectionData.data,
			sectionData.date,
			expandedUrls,
		);
	},

	_updateSectionChildren(
		sectionEl: HTMLElement,
		sectionData: any,
		expandedUrls: Set<string>,
	) {
		const container =
			sectionEl.querySelector(".events-container") ||
			sectionEl.querySelector(".past-events-list");
		if (!container) return;

		const newEntries = sectionData.data as LinkEntry[];
		const existingCardsMap = new Map<string, HTMLElement>();
		container.querySelectorAll("li.event-card[data-id]").forEach((card) => {
			const htmlCard = card as HTMLElement;
			if (htmlCard.dataset.id) {
				existingCardsMap.set(htmlCard.dataset.id, htmlCard);
			}
		});

		const newCardElements = newEntries.map((entry) => {
			let cardEl = existingCardsMap.get(entry.id);
			if (cardEl) {
				// A more advanced version would check if the content has changed and replace if needed.
				// For now, we assume if the ID is the same, the content is the same.
				existingCardsMap.delete(entry.id);
			} else {
				cardEl = this.renderEventCard(entry, sectionData.type === "past");
				const entryUrl = entry.url;
				if (entryUrl && expandedUrls.has(entryUrl)) {
					this._setExpansionState(cardEl, true);
				}
			}
			return cardEl;
		});

		existingCardsMap.forEach((card) => card.remove());

		newCardElements.forEach((cardEl, index) => {
			if (container.children[index] !== cardEl) {
				container.insertBefore(cardEl, container.children[index] || null);
			}
		});

		if (sectionData.type === "past") {
			const countEl = sectionEl.querySelector("h3");
			if (countEl) {
				countEl.textContent = `Past Events (${newEntries.length})`;
			}
		}
	},

	/**
	 * Creates a collapsible section for past events
	 * @param {LinkEntry[]} pastEvents - Array of past event entries
	 * @param {Set<string>} expandedUrls - Set of URLs for expanded event cards
	 * @returns {HTMLElement} The past events section element
	 */
	createPastEventsSection(
		pastEvents: LinkEntry[],
		expandedUrls: Set<string>,
		isExpanded: boolean,
	): HTMLElement {
		const sectionLi = document.createElement("li");
		sectionLi.className = "event-card";
		sectionLi.tabIndex = 0;
		sectionLi.setAttribute("role", "button");
		sectionLi.setAttribute("aria-expanded", String(isExpanded));
		sectionLi.dataset.role = "past-events-container";
		sectionLi.dataset.sectionId = "past-events";

		const headerDiv = document.createElement("div");
		headerDiv.className =
			"flex justify-between items-center py-2 px-4 cursor-pointer";
		headerDiv.innerHTML = `
            <div class="flex items-center gap-4 min-w-0">
                <div class="min-w-0">
                    <h3 class="text-sm text-neutral-500 dark:text-neutral-400">Past Events (${
											pastEvents.length
										})</h3>
                </div>
            </div>
            <div class="flex items-center gap-2 ml-4">
                 <button class="clear-past-btn text-xs text-neutral-500 dark:text-neutral-400 transition-opacity duration-200 py-1 px-2 rounded hover:opacity-100 hover:bg-black/[.05] dark:hover:bg-white/[.05]" aria-label="Clear all past events">Clear All</button>
                 <span class="toggle-indicator text-lg text-neutral-500 dark:text-neutral-400 transition-transform duration-300 ${
										isExpanded ? "rotate-90" : ""
									}">→</span>
             </div>
        `;

		const detailsDiv = document.createElement("div");
		detailsDiv.className =
			"expandedDetails bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700";

		const innerUl = document.createElement("ul");
		innerUl.className =
			"past-events-list space-y-3 p-4 max-h-[1000px] overflow-y-auto";

		pastEvents.forEach((entry) => {
			const card = this.renderEventCard(entry, true);
			innerUl.appendChild(card);
			const entryUrl = entry.url;
			if (entryUrl && expandedUrls.has(entryUrl)) {
				this._setExpansionState(card, true);
			}
		});

		detailsDiv.appendChild(innerUl);
		sectionLi.appendChild(headerDiv);
		sectionLi.appendChild(detailsDiv);

		this._setupPastEventsSectionHandlers(sectionLi, pastEvents);

		return sectionLi;
	},

	/**
	 * Sets up event handlers for the past events section structure
	 * @param {HTMLElement} sectionLi - The main li element acting as the card
	 * @param {LinkEntry[]} pastEvents - Array of past event entries
	 * @returns {void}
	 */
	_setupPastEventsSectionHandlers(
		sectionLi: HTMLElement,
		_pastEvents: LinkEntry[],
	): void {
		const toggleButton = sectionLi.querySelector(".toggle-indicator");

		const toggleSection = () => {
			const isExpanding = sectionLi.getAttribute("aria-expanded") !== "true";
			this._setExpansionState(sectionLi, isExpanding);
			if (toggleButton) {
				toggleButton.classList.toggle("rotate-90", isExpanding);
			}
		};

		toggleButton?.addEventListener("click", (e) => {
			e.stopPropagation();
			toggleSection();
		});

		sectionLi.addEventListener("click", (e) => {
			const target = e.target as HTMLElement;
			if (!target.closest("button") && !target.closest(".expandedDetails")) {
				toggleSection();
			}
		});

		sectionLi.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				if (e.target === sectionLi) {
					e.preventDefault();
					toggleSection();
				}
			}
		});

		const clearPastBtn = sectionLi.querySelector(
			".clear-past-btn",
		) as HTMLButtonElement | null;
		if (clearPastBtn) {
			clearPastBtn.addEventListener("click", async (e) => {
				e.stopPropagation();

				const currentPastEntries = $localEntries
					.get()
					.filter(
						(entry) => entry.details?.date && isInPast(entry.details.date),
					);
				const pastIds = currentPastEntries
					.map((entry) => entry.id)
					.filter((id): id is string => !!id);
				const uniquePastIds = Array.from(new Set(pastIds)) as string[];

				if (
					uniquePastIds.length === 0 ||
					!confirm(`Delete all ${uniquePastIds.length} past events?`)
				) {
					return;
				}

				clearPastBtn.disabled = true;
				clearPastBtn.textContent = "Clearing...";

				try {
					await API.delete(uniquePastIds);
					this.showStatusMessage(
						`Deleted ${uniquePastIds.length} past event(s)`,
					);

					const deletedIdSet = new Set(uniquePastIds);
					const remainingEntries = $localEntries
						.get()
						.filter((entry) => !entry.id || !deletedIdSet.has(entry.id));
					setLocalEntries(remainingEntries);
				} catch (error) {
					console.error("Error deleting past events:", error);
					const errorMessage =
						error instanceof Error ? error.message : String(error);
					this.showError(`Error deleting past event(s): ${errorMessage}`);
					this.refreshList();
				} finally {
					clearPastBtn.disabled = false;
					clearPastBtn.textContent = "Clear All";
				}
			});
		}
	},

	/**
	 * Displays a status message in the UI
	 * @param {string} message - The message to display
	 * @param {boolean} isError - Whether this is an error message
	 * @returns {void}
	 */
	_showStatusMessage(message: string, isError = false): void {
		const statusBar = document.getElementById("statusBar");
		if (!statusBar) return;

		clearTimeout(this._statusTimeout);

		statusBar.textContent = message;
		statusBar.classList.toggle("error", isError);
		statusBar.classList.add("visible");

		if (this._statusTimeout) {
			clearTimeout(this._statusTimeout);
		}

		this._statusTimeout = setTimeout(() => {
			statusBar.classList.remove("visible");
		}, 3000);
	},

	/**
	 * Displays an error message in the UI
	 * @param {string} message - The error message to display
	 * @returns {void}
	 */
	_showError(message: string): void {
		this._showStatusMessage(message, true);
	},

	/**
	 * Clears the input field
	 * @returns {void}
	 */
	clearInput(): void {
		const linkInput = document.getElementById(
			"linkInput",
		) as HTMLInputElement | null;
		if (linkInput) {
			linkInput.value = "";
		}
	},

	/**
	 * Refreshes the list of events from the API
	 * @returns {Promise<void>}
	 */
	async refreshList(): Promise<void> {
		try {
			const { initializeData } = await import("./app");
			await initializeData();
		} catch (error) {
			console.error("Failed to refresh list:", error);
			this._showError("Failed to refresh event list");
		}
	},

	/**
	 * Initializes event delegation for the event list
	 * @returns {void}
	 */
	initEventDelegation(): void {
		// Set up the listener for new entries
		this.on("entryAdded", (id: string) => {
			// We need to wait for the next frame to ensure the element has been
			// painted to the DOM before we apply the animation class.
			requestAnimationFrame(() => {
				const newCard = document.querySelector(
					`li.event-card[data-id="${id}"]`,
				);

				if (newCard) {
					newCard.classList.add("animate-fade-in");
				}
			});
		});

		this.on("statusUpdate", (data: { message: string; isError?: boolean }) => {
			this._showStatusMessage(data.message, data.isError);
		});

		const listElement = document.getElementById("linkList");
		if (!listElement) return;

		listElement.addEventListener("click", (e) => {
			const target = e.target as HTMLElement;
			const listItem = target.closest(
				'li[data-url][tabindex="0"]',
			) as HTMLElement | null;
			if (!listItem) return;

			const url = listItem.dataset.url
				? decodeURIComponent(listItem.dataset.url)
				: "";
			if (!url) return;

			if (target.closest(".delete-btn")) {
				const idToDelete = listItem.dataset.id;

				if (idToDelete) {
					handleDeleteById(idToDelete);
				} else {
					console.error("Could not find ID on list item for URL:", url);
					this._showError("Could not delete item: ID missing.");
				}
				return;
			}

			if (target.closest(".photo-link-text")) {
				e.preventDefault();
				const imgUrl = listItem.dataset.imageUrl;
				const title = target.textContent;
				if (imgUrl) this._showImagePreview(imgUrl, title || undefined);
				return;
			}

			if (target.closest(".preview-btn")) {
				const imgUrl = listItem.dataset.imageUrl;
				const title = listItem.querySelector(
					'[data-field="title"]',
				)?.textContent;
				if (imgUrl) this._showImagePreview(imgUrl, title || undefined);
				return;
			}

			if (target.closest(".edit-mode-btn")) {
				const editBtn = target.closest(
					".edit-mode-btn",
				) as HTMLButtonElement | null;
				if (!editBtn) return;
				const isEditing = listItem.classList.contains("editing");

				if (!isEditing) {
					listItem.classList.add("editing");
					editBtn.textContent = "Save";

					const fields: Record<string, string> = {};
					listItem.querySelectorAll(".editable").forEach((field) => {
						const fieldElement = field as HTMLElement;
						if (!fieldElement.dataset.field) return;
						fields[fieldElement.dataset.field] = fieldElement.textContent || "";
						const input = document.createElement("textarea");
						input.value = fieldElement.textContent || "";
						input.dataset.field = fieldElement.dataset.field;

						const styles = window.getComputedStyle(fieldElement);

						input.className = "edit-input";

						input.style.cssText = `
							height: ${styles.height || "auto"};
							width: 100%;
							font-size: inherit;
							font-family: inherit;
							line-height: inherit;
							padding: 0;
							margin: 0;
							border: none;
							outline: none;
							vertical-align: baseline;
							box-sizing: border-box;
							background: transparent;
							color: inherit;
							resize: none;
							overflow: hidden;
						`;

						const isSingleLine = ["title", "date", "time", "price"].includes(
							fieldElement.dataset.field,
						);
						if (isSingleLine) {
							input.rows = 1;
							input.style.whiteSpace = "nowrap";

							input.addEventListener("keydown", (e) => {
								if (e.key === "Enter") e.preventDefault();
							});
						}

						if (fieldElement.dataset.field === "description") {
							input.style.overflowY = "auto";
							input.style.whiteSpace = "normal";
							input.style.height = styles.height;
						}

						fieldElement.replaceWith(input);
					});

					listItem.dataset.originals = JSON.stringify(fields);

					const cancel = document.createElement("button");
					cancel.className = "cancel-edit";
					cancel.textContent = "Cancel";
					editBtn.after(cancel);
				} else {
					const updates: Record<string, string> = {};
					listItem.querySelectorAll(".edit-input").forEach((input) => {
						const inputElement = input as HTMLTextAreaElement;
						if (inputElement.dataset.field) {
							updates[inputElement.dataset.field] = inputElement.value.trim();
						}
					});

					const entryToUpdate = $localEntries
						.get()
						.find((entry) => entry.url === url);
					if (!entryToUpdate?.id) {
						console.error("Cannot update entry, ID not found for URL:", url);
						this._showError("Failed to save: Event ID missing");
						return;
					}
					const entryId = entryToUpdate.id;

					editBtn.disabled = true;
					const cancelButton = listItem.querySelector(
						".cancel-edit",
					) as HTMLButtonElement | null;
					if (cancelButton) cancelButton.disabled = true;

					const self = this;
					API.update(entryId, updates as Partial<EntryDetails>)
						.then((_updatedEntry: LinkEntry) => {
							self.emit("statusUpdate", { message: "Changes saved" });
							self.refreshList();
						})
						.catch((error) => {
							console.error("Update error:", error);
							self._showError("Failed to save changes");
							self._restoreFields(listItem, true);
						})
						.finally(() => {
							if (!listItem.classList.contains("editing")) {
								editBtn.disabled = false;
								if (cancelButton) cancelButton.disabled = false;
								editBtn.textContent = "Edit";
								listItem.classList.remove("editing");
								listItem.querySelector(".cancel-edit")?.remove();
							}
						});
				}
				return;
			}

			if (target.closest(".cancel-edit")) {
				this._restoreFields(listItem);
				return;
			}

			const headerDiv = listItem.querySelector(":scope > div:first-child");
			if (
				headerDiv?.contains(target) &&
				!target.closest("button, a, input, textarea")
			) {
				this._toggleItemExpansion(listItem);
			}
		});

		listElement.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				const target = e.target as HTMLElement;
				if (target.matches('li[data-url][tabindex="0"]')) {
					e.preventDefault();
					this._toggleItemExpansion(target);
				}
			}
		});
	},

	/**
	 * Toggles expansion state of an item
	 * @param {HTMLElement} listItem - The list item to toggle
	 * @returns {void}
	 */
	_toggleItemExpansion(listItem: HTMLElement): void {
		const targetDetails = listItem.querySelector(".expandedDetails");
		if (!targetDetails) return;

		const isCurrentlyVisible =
			listItem.getAttribute("aria-expanded") === "true";
		const expandTarget = !isCurrentlyVisible;

		document
			.querySelectorAll('li[data-url][role="button"][aria-expanded="true"]')
			.forEach((expandedLi) => {
				if (expandedLi !== listItem) {
					this._setExpansionState(expandedLi as HTMLElement, false);
				}
			});

		this._setExpansionState(listItem, expandTarget);
	},

	/**
	 * Restores original fields after editing
	 * @param {HTMLElement} item - The element containing fields to restore
	 * @param {boolean} keepValues - Whether to keep edited values
	 * @returns {void}
	 */
	_restoreFields(item: HTMLElement, keepValues = false): void {
		try {
			if (!keepValues && item.dataset.originals) {
				const originals = JSON.parse(item.dataset.originals);
				item.querySelectorAll(".edit-input").forEach((input) => {
					const inputElement = input as HTMLTextAreaElement;
					const field = document.createElement("span");
					field.className = "editable";
					if (inputElement.dataset.field) {
						field.dataset.field = inputElement.dataset.field;
						field.textContent = originals[inputElement.dataset.field] || "";
					}
					inputElement.replaceWith(field);
				});
			} else {
				item.querySelectorAll(".edit-input").forEach((input) => {
					const inputElement = input as HTMLTextAreaElement;
					const field = document.createElement("span");
					field.className = "editable";
					if (inputElement.dataset.field) {
						field.dataset.field = inputElement.dataset.field;
						field.textContent = inputElement.value;
					}
					inputElement.replaceWith(field);
				});
			}

			const editBtn = item.querySelector(".edit-mode-btn");
			if (editBtn) editBtn.textContent = "Edit";
			item.classList.remove("editing");
			item.querySelector(".cancel-edit")?.remove();
			delete item.dataset.originals;
		} catch (e) {
			console.error("Error restoring fields:", e);
		}
	},

	/**
	 * Creates a section for events grouped by date
	 * @param {string} title - The title for the section
	 * @param {LinkEntry[]} entries - Array of event entries
	 * @param {Date|null} dateObj - Date object for the section
	 * @param {Set<string>|null} expandedUrls - Set of URLs for expanded event cards
	 * @returns {HTMLElement} The section element
	 */
	_createSection(
		title: string,
		entries: LinkEntry[],
		dateObj: Date | null = null,
		expandedUrls: Set<string> | null = null,
	): HTMLElement {
		const section = document.createElement("li");
		section.className = "day-section";

		const sectionId = dateObj
			? `date-${dateObj.toISOString().split("T")[0]}`
			: title === "Fetching details"
				? "undated"
				: "unknown";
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
			: title;

		section.innerHTML = `
			<div class="flex items-center my-6">
				<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
				<span class="mx-4 text-xs text-neutral-500 dark:text-neutral-400">${dateLabel}</span>
				<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
			</div>
			<ul class="events-container space-y-3"></ul>
		`;

		const container = section.querySelector(".events-container");
		if (container) {
			entries.forEach((entry) => {
				const card = this.renderEventCard(entry);
				container.appendChild(card);
				const entryUrl = entry.url;
				if (entryUrl && expandedUrls && expandedUrls.has(entryUrl)) {
					const detailsElement = card.querySelector(".expandedDetails");
					if (detailsElement) {
						this._setExpansionState(card, true);
					}
				}
			});
		}

		return section;
	},

	/**
	 * Updates the favicon to a calendar icon with the current day.
	 */
	updateFavicon(): void {
		const day = new Date().getDate();
		const link = document.querySelector("link[rel='icon']") as HTMLLinkElement;
		if (link) {
			link.href = `data:image/svg+xml;base64,${btoa(createCalendarSvg(day))}`;
		}
	},

	/**
	 * Handles the animated removal of an entry and updates the state.
	 * @param {string} id - The ID of the event to delete.
	 */
	deleteEntry(id: string): void {
		const entryToDelete = $localEntries.get().find((entry) => entry.id === id);
		if (!entryToDelete) {
			console.warn(`Attempted to delete non-existent entry with id: ${id}`);
			return;
		}

		const element = document.querySelector(
			`li.event-card[data-id="${id}"]`,
		) as HTMLElement | null;

		if (element) {
			element.classList.add("animate-fade-out");
			setTimeout(() => {
				setLocalEntries($localEntries.get().filter((e) => e.id !== id));
			}, 150); // Corresponds to animation duration
		} else {
			// If element not in DOM, just update state
			setLocalEntries($localEntries.get().filter((e) => e.id !== id));
		}

		// Trigger the API call in the background
		API.delete([id]).catch((error) => {
			console.error("Failed to delete event from server:", error);
			UI.showError("Failed to delete event. Restoring list.");
			// Simple rollback on failure
			UI.refreshList();
		});
	},

	/**
	 * Displays a preview of an image in a dialog.
	 * @param {string} imageUrl - The URL of the image to display.
	 * @param {string} [title] - The optional title for the image.
	 */
	_showImagePreview(imageUrl: string, title?: string): void {
		const dialog = document.querySelector(
			".image-dialog",
		) as HTMLDialogElement | null;
		const img = dialog?.querySelector("img") as HTMLImageElement | null;
		if (!dialog || !img) return;

		dialog.classList.add("loading");
		dialog.showModal();

		img.style.opacity = "0";

		img.onload = () => {
			dialog.classList.remove("loading");
			img.style.opacity = "1";
		};

		img.onerror = () => {
			dialog.classList.remove("loading");
			img.alt = "Failed to load image";
			img.style.opacity = "1";
		};

		img.alt = title || "Event preview";

		const determineImageSource = (url: string | null | undefined): string => {
			if (!url) {
				img.alt = "Image not available";
				return "";
			}
			if (url.startsWith("/images/") || url.startsWith("blob:")) {
				return url;
			}
			if (url.startsWith("http")) {
				try {
					const hostname = new URL(url).hostname;
					const requiresProxy = ["instagram.com", ".cdninstagram.com"].some(
						(domain) =>
							domain.startsWith(".")
								? hostname.endsWith(domain)
								: hostname === domain,
					);
					if (requiresProxy) {
						return `/api/proxy?url=${encodeURIComponent(url)}`;
					}
				} catch (e) {
					console.warn(
						`Failed to parse URL, falling back to direct load: ${url}`,
						e,
					);
				}
				return url;
			}
			console.warn(
				`Using direct source for potentially relative/unknown URL format: ${url}`,
			);
			return url;
		};

		img.src = determineImageSource(imageUrl);
	},

	/**
	 * Closes the image preview dialog.
	 */
	_closeImageDialog(): void {
		const dialog = document.querySelector(
			".image-dialog",
		) as HTMLDialogElement | null;
		const img = dialog?.querySelector("img") as HTMLImageElement | null;
		if (!dialog) return;

		dialog.close();

		if (img) {
			setTimeout(() => {
				img.src = "";
				img.style.opacity = "0";
			}, 50);
		}
	},
};

onSet($localEntries, ({ newValue }) => {
	UI.renderList(newValue);
});

export { UI };
