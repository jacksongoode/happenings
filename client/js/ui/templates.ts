import { EVENT_CONSTANTS, FIELD_FALLBACKS } from "../../../common/constants";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { isTextSource } from "../../../common/utils/url";
import { getFavicon } from "../utils";

const ICONS: Record<string, string> = {
	image: `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-image"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>`,
	"trash-2": `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-trash-2"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>`,
	"calendar-plus": `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-calendar-plus"><path d="M8 2v4"/><path d="M16 2v4"/><path d="M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8"/><path d="M3 10h18"/><path d="M16 19h6"/><path d="M19 16v6"/></svg>`,
	info: `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-info"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
	"minimize-2": `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-minimize-2"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/></svg>`,
	"log-in": `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-log-in"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/></svg>`,
	eye: `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-eye"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>`,
	"eye-off": `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-eye-off"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>`,
	"chevron-down": `<svg xmlns="http://www.w3.org/2000/svg" width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down"><path d="m6 9 6 6 6-6"/></svg>`,
};

/** Inline SVG by name; returns "" for unknown names (no runtime icon lib). */
export const Icon = (name: string, size = 16) => {
	const svg = ICONS[name];
	return svg ? svg.replace(/SIZE/g, size.toString()) : "";
};

// Favicons that failed render as 🌐 straight away, so re-renders don't flicker.
const failedFavicons = ((window as any).failedFavicons = new Set<string>());

const Favicon = (
	url: string,
	isLoading: boolean,
	faviconUrl: string,
	palette?: string[],
) => {
	// Photos: permanent orb from their palette (hex-validated — user-editable input).
	const [core, edge] = (palette || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
	if (core && edge) {
		return `<div class="favicon-container w-6 h-6 shrink-0 flex items-center justify-center">
			<div class="w-6 h-6 rounded-full" style="background: radial-gradient(circle at 30% 30%, ${core}, ${edge});"></div>
		</div>`;
	}
	if (url.includes("/images/")) {
		return `<span class="w-6 h-6 flex items-center justify-center text-lg shrink-0" aria-hidden="true">🖼️</span>`;
	}
	// Show the favicon as soon as we know the domain — even while the rest of
	// the card is loading (the browser fetches /api/favicon right away).
	if (faviconUrl && !failedFavicons.has(faviconUrl)) {
		return `<div class="favicon-container w-6 h-6 shrink-0 flex items-center justify-center text-lg">
				<img src="${faviconUrl}" alt="" class="w-full h-full rounded-sm object-contain event-favicon"
				 onerror="failedFavicons.add(this.getAttribute('src'));this.replaceWith('🌐');">
			 </div>`;
	}
	if (isLoading) {
		return `<div class="favicon-container w-6 h-6 shrink-0 flex items-center justify-center">
			<div class="w-6 h-6 rounded-sm loading-placeholder"></div>
		</div>`;
	}
	return `<div class="favicon-container w-6 h-6 shrink-0 flex items-center justify-center text-lg">🌐</div>`;
};

export const Placeholder = (classes: string) =>
	`<div class="${classes} loading-placeholder"></div>`;

const DetailRow = (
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
	const faviconUrl = details.icon || getFavicon(url);
	const palette = entry.tempPalette || entry.details?.palette;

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
				${Favicon(url, isLoading, faviconUrl, palette)}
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
								: `${details.via ? `<span>${details.via}</span> • ` : ""}
									${displayDate !== EVENT_CONSTANTS.DATE_TBD ? `<span class="event-date">${displayDate} • </span>` : ""}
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
	entryId?: string,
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
			${
				details.isRepeating && details.recurrence?.humanReadable
					? `
			<div class="details-grid">
				<span class="details-label select-none">Repeats</span>
				<span>${details.recurrence.humanReadable}</span>
			</div>`
					: ""
			}
			${
				isTextSource(url)
					? ""
					: `<div class="details-grid">
				<span class="details-label select-none">Site</span>
				<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline break-all">${url}</a>
			</div>`
			}
			<div class="flex justify-between items-center mt-4">
				<a href="/api/calendar/export/${entryId || ""}" class="btn-subtle" download="${details.title || "event"}.ics">
					${Icon("calendar-plus")}
					<span>Add</span>
				</a>
				<div class="flex gap-2">
					<button class="edit-mode-btn">Edit</button>
				</div>
			</div>
		</div>`;
};

export const SectionDivider = (label: string) => `
	<div class="flex items-center my-6">
		<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
		<span class="mx-4 text-xs text-neutral-500 dark:text-neutral-400 select-none">${label}</span>
		<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
	</div>`;

const CollapsibleSectionHeader = (
	count: number,
	label: string,
	extra?: string,
) => `
	<div class="event-card-header flex justify-between items-center h-10 px-4 cursor-pointer select-none">
		<div class="flex items-center gap-4 min-w-0">
			<div class="min-w-0">
				<h3 class="text-sm text-neutral-500 dark:text-neutral-400">${label} (${count})</h3>
			</div>
		</div>
		<div class="flex items-center gap-2 ml-4">
			${extra || ""}
			<span class="toggle-indicator text-neutral-500 dark:text-neutral-400 transition-transform duration-300">${Icon("chevron-down", 20)}</span>
		</div>
	</div>`;

export const PastEventsHeader = (count: number) =>
	CollapsibleSectionHeader(
		count,
		"Past Events",
		`<button class="clear-past-btn text-xs text-neutral-500 dark:text-neutral-400 transition-opacity duration-200 py-1 px-2 rounded hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5" aria-label="Clear all past events">Clear All</button>`,
	);

export const RepeatingEventsHeader = (count: number) =>
	CollapsibleSectionHeader(count, "Repeating Events");
