import { EVENT_CONSTANTS, FIELD_FALLBACKS } from "../../../common/constants";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { getFavicon } from "../utils";

export const Icon = (name: string) => `<i data-lucide="${name}"></i>`;

export const Favicon = (
	url: string,
	isLoading: boolean,
	tempPreviewUrl?: string,
	faviconUrl?: string,
) => {
	const placeholderClass = "loading-placeholder";
	if (isLoading && tempPreviewUrl) {
		return `<div class="favicon-container w-6 h-6 shrink-0">
					<img src="${tempPreviewUrl}" alt="Uploading..." class="w-full h-full rounded-sm object-contain event-favicon">
				 </div>`;
	}
	if (url.includes("/images/")) {
		return `<span class="w-6 h-6 flex items-center justify-center text-lg shrink-0" aria-hidden="true">🖼️</span>`;
	}
	if (faviconUrl) {
		return `<div class="favicon-container w-6 h-6 shrink-0 flex items-center justify-center text-lg">
					<div class="w-full h-full ${placeholderClass} favicon-placeholder"></div>
					<img src="${faviconUrl}" alt="" class="w-full h-full rounded-sm object-contain event-favicon" style="display:none;"
						 onload="this.style.display=''; const placeholder = this.previousElementSibling; if (placeholder) placeholder.style.display='none';"
						 onerror="this.parentElement.innerHTML='🌐';">
				 </div>`;
	}
	return `<div class="w-6 h-6 shrink-0 ${placeholderClass}"></div>`;
};

export const Placeholder = (classes: string) =>
	`<div class="${classes} loading-placeholder"></div>`;

export const DetailRow = (
	details: EntryDetails,
	field: keyof EntryDetails,
	label: string,
) => {
	const value = details[field];
	const displayValue = value || FIELD_FALLBACKS[field] || "";

	let valueHtml: string;
	if (
		field === "location" &&
		details.mapLink &&
		value &&
		value !== EVENT_CONSTANTS.LOCATION_TBD
	) {
		const displayText = details.location_title || value;
		valueHtml = `<a href="${details.mapLink}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline editable select-none" data-field="location">${displayText}</a>`;
	} else {
		valueHtml = `<span class="editable" data-field="${field}">${displayValue}</span>`;
	}

	return `
	  <div class="details-grid">
		<span class="details-label select-none">${label}</span>
		${valueHtml}
	  </div>
	`;
};

export const CardHeader = (
	entry: LinkEntry,
	isLoading: boolean,
	url: string,
	details: EntryDetails,
) => {
	const faviconUrl = getFavicon(url);

	const displayDate = details.date || EVENT_CONSTANTS.DATE_TBD;
	const displayTime = details.time || EVENT_CONSTANTS.TIME_TBD;
	const displayLocation =
		details.location_title ||
		(details.location && details.location !== EVENT_CONSTANTS.LOCATION_TBD
			? details.location.split(",")[0]
			: EVENT_CONSTANTS.LOCATION_TBD);

	return `
		<div class="event-card-header flex justify-between items-center p-4 cursor-pointer">
			<div class="flex items-center gap-4 min-w-0">
				${Favicon(url, isLoading, entry.tempPreviewUrl, faviconUrl)}
				<div class="min-w-0 event-text-container">
					<h3 class="text-sm event-title">
						${
							isLoading
								? Placeholder("h-5 w-48")
								: `<span class="editable" data-field="title">${details.title || new URL(url).hostname}</span>`
						}
					</h3>
					<div class="text-xs text-neutral-500 dark:text-neutral-400 event-subtext">
						${
							isLoading
								? Placeholder("h-4 w-32")
								: `${displayDate !== EVENT_CONSTANTS.DATE_TBD ? `<span>${displayDate}</span> • ` : ""}
									${displayTime !== EVENT_CONSTANTS.TIME_TBD ? `<span>${displayTime}</span> • ` : ""}
									<span>${displayLocation}</span>`
						}
					</div>
				</div>
			</div>
			<div class="flex items-center gap-2 ml-4">
				${
					details.image && !isLoading
						? `<button class="preview-btn icon-button" style="cursor:pointer;" aria-label="Preview image">${Icon("image")}</button>`
						: ""
				}
				${
					!isLoading
						? `<button class="delete-btn icon-button" style="cursor:pointer;" aria-label="Delete event" data-id="${entry.id}">${Icon("trash-2")}</button>`
						: ""
				}
			</div>
		</div>`;
};

export const CardExpanded = (
	isLoading: boolean,
	url: string,
	details: EntryDetails,
) => {
	if (isLoading) {
		return `
			<div class="p-4 space-y-4">
				${Placeholder("h-4 w-3/4")}
				${Placeholder("h-4 w-1/2")}
			</div>`;
	}

	const detailFields = [
		["date", "Date"],
		["time", "Time"],
		["location", "Location"],
		["price", "Price"],
		["organizer", "Organizer"],
		["description", "Details"],
	] as const;

	return `
		<div class="p-4 space-y-3">
			${detailFields.map(([field, label]) => DetailRow(details, field, label)).join("")}
			<div class="details-grid">
				<span class="details-label select-none">Site</span>
				<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline break-all">${url}</a>
			</div>
			<div class="flex justify-end">
				<button class="edit-mode-btn">Edit</button>
			</div>
		</div>`;
};

export const SectionDivider = (label: string) => `
	<div class="flex items-center my-6">
		<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
		<span class="mx-4 text-xs text-neutral-500 dark:text-neutral-400 select-none">${label}</span>
		<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
	</div>`;

export const PastEventsHeader = (count: number, isExpanded: boolean) => `
	<div class="event-card-header flex justify-between items-center py-2 px-4 cursor-pointer">
		<div class="flex items-center gap-4 min-w-0">
			<div class="min-w-0">
				<h3 class="text-sm text-neutral-500 dark:text-neutral-400">Past Events (${count})</h3>
			</div>
		</div>
		<div class="flex items-center gap-2 ml-4">
				<button class="clear-past-btn text-xs text-neutral-500 dark:text-neutral-400 transition-opacity duration-200 py-1 px-2 rounded hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5" aria-label="Clear all past events">Clear All</button>
				<span class="toggle-indicator text-lg text-neutral-500 dark:text-neutral-400 transition-transform duration-300 ${
					isExpanded ? "rotate-90" : ""
				}">→</span>
		</div>
	</div>`;
