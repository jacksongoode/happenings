import { getFavicon, sortEntries } from './utils';
import { handleDelete, showImagePreview } from './app';
import { API } from './api';
import type { LinkEntry } from '../../common/types';

function createLocalDate(dateStr: string | undefined): Date {
	// Handle formatted dates like "Sat, Feb 1, 2025" or "Sat, Feb 1, 2025 - Sun, Feb 16, 2025"
	if (dateStr && dateStr.includes(',')) {
		// If it's a range, use the *last* date for past event determination
		const dateParts = dateStr.split(' - ');
		const dateToParse = dateParts[dateParts.length - 1]; // Get the last part
		// Try to parse using Date constructor
		const parsed = new Date(dateToParse);
		if (!isNaN(parsed.getTime())) {
			return parsed;
		}
	}

	// Handle ISO format dates like "2025-05-17"
	if (dateStr && dateStr.includes('-') && dateStr.split('-').length === 3) {
		const [year, month, day] = dateStr.split('-').map(Number);
		if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
			return new Date(year, month - 1, day);
		}
	}

	// Return a far-future date for "Date TBD" or invalid dates
	// This ensures they appear at the end of sorted lists
	return new Date(9999, 11, 31);
}

// Minimal helper to check if an event date is in the past
function isInPast(dateStr: string | undefined): boolean {
	if (!dateStr || dateStr === 'Date TBD') return false;
	const eventDate = createLocalDate(dateStr);
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	return !isNaN(eventDate.getTime()) && eventDate.getTime() < today.getTime();
}

const UI = {
	_statusTimeout: null as NodeJS.Timeout | null,

	renderEventCard(entry: LinkEntry, isPast = false): HTMLElement {
		const url = entry.url;
		if (!url) return document.createElement('li');

		const faviconUrl = getFavicon(url);
		const details = entry.details || {};
		const isLoading = !entry.details;

		// Use the passed flag directly, avoiding recalculation
		const isPastEvent = !isLoading && isPast;

		const li = document.createElement('li');
		li.className = `event-card ${isPastEvent ? 'past-event' : ''}`;
		li.dataset.url = encodeURIComponent(url);
		li.tabIndex = 0; // Make the list item focusable
		li.setAttribute('role', 'button'); // Add role="button"
		li.setAttribute('aria-expanded', 'false'); // Initial state

		// Store image URL in data attribute for easy access by event delegation
		if (details?.image) {
			li.dataset.imageUrl = details.image;
		}

		// Use the new .loading-placeholder component class
		const placeholderClass = 'loading-placeholder';

		li.innerHTML = `
			<div class="flex justify-between items-center p-4 cursor-pointer">
				<div class="flex items-center gap-4 min-w-0">
					${
						isLoading
							? `<div class="w-6 h-6 ${placeholderClass} shrink-0"></div>`
							: `<img src="${faviconUrl}" alt="" class="w-6 h-6 rounded-sm object-contain shrink-0">`
					}
					<div class="min-w-0">
						<h3 class="text-sm truncate">
							${
								isLoading
									? `<div class="h-5 w-48 ${placeholderClass}"></div>`
									: `<span class="editable" data-field="title">${details.title || new URL(url).hostname}</span>`
							}
						</h3>
						<div class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
							${
								isLoading
									? `<div class="h-4 w-32 ${placeholderClass}"></div>`
									: `${details.date !== 'Date TBD' ? `<span>${details.date}</span> • ` : ''}
									${details.time !== 'No specific time' ? `<span>${details.time}</span> • ` : ''}
									<span>${details.location?.split(',')[0] || 'Location TBD'}</span>`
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
						📷
					</button>`
							: ''
					}
					${
						!isLoading
							? `
					<button
						class="delete-btn icon-button"
						style="cursor:pointer;"
						aria-label="Delete event"
					>
						×
					</button>`
							: ''
					}
				</div>
			</div>
			<div class="expandedDetails hidden bg-neutral-100/50 dark:bg-neutral-800/50 border-t border-neutral-200 dark:border-neutral-700">
				${
					!isLoading
						? `
					<div class="p-4 space-y-3">
						${
							details.date
								? `
							<div class="details-grid">
								<span class="details-label">Date</span>
								<span class="editable" data-field="date">${details.date}</span>
							</div>
						`
								: ''
						}
						${
							details.time
								? `
							<div class="details-grid">
								<span class="details-label">Time</span>
								<span class="editable" data-field="time">${details.time}</span>
							</div>
						`
								: ''
						}
						${
							details.location
								? `
							<div class="details-grid">
								<span class="details-label">Location</span>
								${
									details.mapLink
										? `<a href="${details.mapLink}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline editable" data-field="location">${details.location}</a>`
										: `<span class="editable" data-field="location">${details.location}</span>`
								}
							</div>
						`
								: ''
						}
						${
							details.price
								? `
							<div class="details-grid">
								<span class="details-label">Price</span>
								<span class="editable" data-field="price">${details.price}</span>
							</div>
						`
								: ''
						}
						${
							details.organizer
								? `
							<div class="details-grid">
								<span class="details-label">Organizer</span>
								<span class="editable" data-field="organizer">${details.organizer}</span>
							</div>
						`
								: ''
						}
						${
							details.description
								? `
							<div class="details-grid">
								<span class="details-label">Details</span>
								<span class="editable" data-field="description">${details.description}</span>
							</div>
						`
								: ''
						}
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

		// Remove all individual event listeners - everything is handled by delegation now
		return li;
	},

	updateList(entries: LinkEntry[]) {
		// Store expanded states before updating
		const expandedUrls = new Set<string>();
		// Select elements that do NOT have the 'hidden' class
		document.querySelectorAll('.expandedDetails:not(.hidden)').forEach((details) => {
			const listItem = details.closest('li[data-url]') as HTMLElement;
			if (listItem && listItem.dataset.url) {
				const decodedUrl = decodeURIComponent(listItem.dataset.url);
				expandedUrls.add(decodedUrl);
			}
		});

		// Separate dated and undated entries
		const datedEntries: LinkEntry[] = [];
		const undatedEntries: LinkEntry[] = [];

		entries.forEach((entry) => {
			if (entry.details?.date && entry.details.date !== 'Date TBD') {
				datedEntries.push(entry);
			} else {
				// Prioritize entries without details (being analyzed) at the top
				undatedEntries.unshift(entry);
			}
		});

		// Sort dated entries by date
		datedEntries.sort((a, b) => {
			if (!a.details?.date || a.details.date === 'Date TBD') return 1;
			if (!b.details?.date || b.details.date === 'Date TBD') return -1;

			const dateA = createLocalDate(a.details.date);
			const dateB = createLocalDate(b.details.date);

			// If either date is invalid, push it to the end
			if (isNaN(dateA.getTime())) return 1;
			if (isNaN(dateB.getTime())) return -1;

			return dateA.getTime() - dateB.getTime();
		});

		const list = document.getElementById('linkList');
		if (!list) return;
		list.innerHTML = ''; // Clear the list

		// Separate past and future events
		const pastEvents: LinkEntry[] = [];
		const futureEvents: LinkEntry[] = [];
		datedEntries.forEach((entry) => {
			if (entry.details?.date && isInPast(entry.details.date)) {
				pastEvents.push(entry);
			} else {
				futureEvents.push(entry);
			}
		});

		// Group entries by date
		type DateGroup = { date: Date; entries: LinkEntry[]; dateStr: string };
		const groupEntries = (entriesToGroup: LinkEntry[]): DateGroup[] => {
			const groups: DateGroup[] = [];
			let currentDate: string | null = null;
			let currentGroup: DateGroup | null = null;

			entriesToGroup.forEach((entry) => {
				// Skip entries with invalid dates
				if (!entry.details?.date || entry.details.date === 'Date TBD') {
					return;
				}

				const eventDate = createLocalDate(entry.details.date);
				// Skip entries if date couldn't be parsed
				if (isNaN(eventDate.getTime())) {
					return;
				}

				const dateStr = eventDate.toDateString();

				if (dateStr !== currentDate) {
					currentGroup = {
						date: eventDate,
						entries: [],
						dateStr,
					};
					groups.push(currentGroup);
					currentDate = dateStr;
				}
				if (currentGroup) {
					currentGroup.entries.push(entry);
				}
			});
			return groups;
		};

		// Create past events section if needed
		if (pastEvents.length > 0) {
			list.appendChild(this.createPastEventsSection(pastEvents, expandedUrls));
		}

		// Updated rendering flow
		if (undatedEntries.length > 0) {
			list.appendChild(this.createSection('Fetching details', undatedEntries, null, expandedUrls));
		}

		// Only group future events by date
		const futureGroups = groupEntries(futureEvents);
		futureGroups.forEach((group) => {
			list.appendChild(this.createSection('', group.entries, group.date, expandedUrls));
		});

		// Update clear all button visibility
		const clearAllBtn = document.getElementById('clearAllBtn');
		if (clearAllBtn) {
			clearAllBtn.style.display = entries.length ? 'block' : 'none';
		}

		// Update force clear button visibility (only show on localhost)
		const forceClearBtn = document.getElementById('forceClearBtn');
		if (forceClearBtn) {
			const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
			forceClearBtn.style.display = isLocalhost ? 'block' : 'none';
		}
	},

	/**
	 * Creates a collapsible section for past events
	 * @param {LinkEntry[]} pastEvents - Array of past event entries
	 * @param {Set<string>} expandedUrls - Set of URLs for expanded event cards
	 * @returns {HTMLElement} The past events section element
	 */
	createPastEventsSection(pastEvents: LinkEntry[], expandedUrls: Set<string>): HTMLElement {
		// Create section container
		const section = document.createElement('li');
		section.className = 'past-events-group';

		// Create header with count and actions
		const header = document.createElement('div');
		header.className = 'past-events-header';
		header.tabIndex = 0; // Make header focusable
		header.setAttribute('role', 'button'); // Indicate it acts like a button
		header.setAttribute('aria-expanded', 'false'); // Initial state is collapsed
		header.innerHTML = `
			<span>Past Events (${pastEvents.length})</span>
			<div class="past-events-actions">
				<button class="clear-past-btn">Clear All</button>
				<span class="past-events-indicator">→</span>
			</div>
		`;

		// Create container for the past events
		const container = document.createElement('ul');
		container.className = 'events-container space-y-3 collapsed';

		// Add past events to container
		pastEvents.forEach((entry) => {
			const card = this.renderEventCard(entry, true);
			container.appendChild(card);
			const entryUrl = entry.url;
			// Restore expanded state by removing 'hidden' class
			if (entryUrl && expandedUrls.has(entryUrl)) {
				card.querySelector('.expandedDetails')?.classList.remove('hidden');
			}
		});

		// Set up event handlers
		this.setupPastEventsSectionHandlers(header, container, pastEvents);

		// Assemble the section
		section.appendChild(header);
		section.appendChild(container);

		return section;
	},

	/**
	 * Sets up event handlers for the past events section
	 * @param {HTMLElement} header - The section header element
	 * @param {HTMLElement} container - The container element for past events
	 * @param {LinkEntry[]} pastEvents - Array of past event entries
	 */
	setupPastEventsSectionHandlers(header: HTMLElement, container: HTMLElement, pastEvents: LinkEntry[]) {
		const toggleSection = () => {
			const isCollapsed = container.classList.toggle('collapsed');
			header.setAttribute('aria-expanded', String(!isCollapsed));
			const indicator = header.querySelector('.past-events-indicator') as HTMLElement | null;
			if (indicator) {
				indicator.textContent = isCollapsed ? '→' : '↓';
			}
		};

		// Add event listener to toggle indicator
		header.querySelector('.past-events-indicator')?.addEventListener('click', (e) => {
			e.stopPropagation();
			toggleSection();
		});

		// Add click handler for the header (excluding buttons)
		header.addEventListener('click', (e) => {
			const target = e.target as HTMLElement;
			if (!target.closest('.clear-past-btn') && !target.closest('.past-events-indicator')) {
				toggleSection();
			}
		});

		// Add keydown handler for Enter/Space on the header itself
		header.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault(); // Prevent default space scroll / button click
				toggleSection();
			}
		});

		// Add clear all functionality
		header.querySelector('.clear-past-btn')?.addEventListener('click', (e) => {
			e.stopPropagation();

			// Get all past event URLs
			const pastUrls = pastEvents.map((entry) => entry.url).filter((url): url is string => !!url);

			// If no past events, do nothing
			if (pastUrls.length === 0) return;

			// Confirm before deleting
			if (confirm(`Delete all ${pastUrls.length} past events?`)) {
				// Delete each past event
				Promise.all(pastUrls.map((url) => API.delete(url)))
					.then(() => {
						this.showStatusMessage(`Deleted ${pastUrls.length} past events`);
						this.refreshList();
					})
					.catch((error) => {
						console.error('Error deleting past events:', error);
						this.showError('Failed to delete some past events');
						this.refreshList();
					});
			}
		});
	},

	showStatusMessage(message, isError = false) {
		const statusBar = document.getElementById('statusBar');
		if (!statusBar) return;

		clearTimeout(this._statusTimeout);

		statusBar.textContent = message;
		statusBar.classList.toggle('error', isError);
		statusBar.classList.add('visible');

		this._statusTimeout = setTimeout(() => {
			statusBar.classList.remove('visible');
		}, 3000);
	},

	showError(message) {
		this.showStatusMessage(message, true);
	},

	clearInput() {
		const linkInput = document.getElementById('linkInput') as HTMLInputElement | null;
		if (linkInput) {
			linkInput.value = '';
		}
	},

	async refreshList() {
		try {
			const response = await API.get();
			const entries: LinkEntry[] = Array.isArray(response) ? response : response?.entries || [];
			this.updateList(entries);
		} catch (error) {
			console.error('Failed to refresh list:', error);
			this.showError('Failed to refresh event list');
		}
	},

	// Simplified event delegation implementation
	initEventDelegation() {
		const listElement = document.getElementById('linkList');
		if (!listElement) return;

		// Single event listener for all list interactions
		listElement.addEventListener('click', (e) => {
			const target = e.target as HTMLElement;
			const listItem = target.closest('li[data-url][tabindex="0"]') as HTMLElement | null; // Ensure it's our focusable li
			if (!listItem) return;

			const url = listItem.dataset.url ? decodeURIComponent(listItem.dataset.url) : '';
			if (!url) return;

			// Handle different actions based on click target
			if (target.closest('.delete-btn')) {
				// Call the external delete handler from app.js
				handleDelete(url);
				return;
			}

			if (target.closest('.preview-btn')) {
				// Get image info directly from DOM attributes
				const imgUrl = listItem.dataset.imageUrl;
				const title = listItem.querySelector('[data-field="title"]')?.textContent;
				if (imgUrl) showImagePreview(imgUrl, title || undefined);
				return;
			}

			if (target.closest('.edit-mode-btn')) {
				const editBtn = target.closest('.edit-mode-btn') as HTMLButtonElement | null;
				if (!editBtn) return;
				const isEditing = listItem.classList.contains('editing');

				if (!isEditing) {
					// Enter edit mode
					listItem.classList.add('editing');
					editBtn.textContent = 'Save';

					// Convert editable fields to inputs
					const fields: Record<string, string> = {};
					listItem.querySelectorAll('.editable').forEach((field) => {
						const fieldElement = field as HTMLElement;
						if (!fieldElement.dataset.field) return;
						fields[fieldElement.dataset.field] = fieldElement.textContent || '';
						const input = document.createElement('textarea');
						input.value = fieldElement.textContent || '';
						input.dataset.field = fieldElement.dataset.field;

						// Get computed styles
						const styles = window.getComputedStyle(fieldElement);

						input.className = 'edit-input';

						// Base styles applied to all inputs
						input.style.cssText = `
							height: ${styles.height || 'auto'};
							width: 100%; /* Ensure full width */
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
							overflow: hidden; /* Default hidden for both x and y */
						`;

						// Single-line specific adjustments (including title)
						const isSingleLine = ['title', 'date', 'time', 'price'].includes(fieldElement.dataset.field);
						if (isSingleLine) {
							input.rows = 1; // Explicitly set rows to 1
							input.style.whiteSpace = 'nowrap'; // Prevent wrapping
							// overflow: hidden is already set in base styles

							// Add keydown listener to prevent Enter key
							input.addEventListener('keydown', function (e) {
								if (e.key === 'Enter') e.preventDefault();
							});
						}

						// Description specific adjustments
						if (fieldElement.dataset.field === 'description') {
							input.style.overflowY = 'auto'; // Allow scrolling vertically
							input.style.whiteSpace = 'normal'; // Allow wrapping
							// Retain computed height for description but allow scroll
							input.style.height = styles.height;
							// width: 100% is already set in base styles
							// overflow-x: hidden is already set via overflow: hidden
						}

						// Replace the field with the textarea
						fieldElement.replaceWith(input);
					});

					// Store original values for cancellation
					listItem.dataset.originals = JSON.stringify(fields);

					// Add cancel button
					const cancel = document.createElement('button');
					cancel.className = 'cancel-edit';
					cancel.textContent = 'Cancel';
					editBtn.after(cancel);
				} else {
					// Save edits
					const updates: Record<string, string> = {};
					listItem.querySelectorAll('.edit-input').forEach((input) => {
						const inputElement = input as HTMLTextAreaElement;
						if (inputElement.dataset.field) {
							updates[inputElement.dataset.field] = inputElement.value.trim();
						}
					});

					editBtn.disabled = true;

					const self = this; // Reference 'this' for use inside Promise
					API.update(url, updates)
						.then((response: LinkEntry[]) => {
							self.showStatusMessage('Changes saved');
							// Update the list with the response from the API
							// The response now contains the correctly updated mapLink from the backend
							self.updateList(sortEntries(response));
						})
						.catch((error) => {
							console.error('Update error:', error);
							self.showError('Failed to save changes');
							// Restore fields but keep edited values on failure
							self.restoreFields(listItem, true);
						})
						.finally(() => {
							editBtn.disabled = false;
							editBtn.textContent = 'Edit';
							listItem.classList.remove('editing');
							listItem.querySelector('.cancel-edit')?.remove();
						});
				}
				return;
			}

			// Handle cancel button
			if (target.closest('.cancel-edit')) {
				this.restoreFields(listItem);
				return;
			}

			// Toggle details when clicking on the card header (except buttons, input, textarea, a, .expandedDetails)
			// This click listener handles mouse clicks
			if (!target.closest('button, input, textarea, a, .expandedDetails')) {
				this.toggleItemExpansion(listItem);
			}
		});

		// Add keydown listener for keyboard interaction (Enter/Space to toggle)
		listElement.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				const target = e.target as HTMLElement;
				// Check if the event target is one of our focusable list items
				if (target.matches('li[data-url][tabindex="0"]')) {
					e.preventDefault(); // Prevent default space bar scroll
					this.toggleItemExpansion(target);
				}
			}
		});
	},

	// Extracted logic for toggling item expansion to be reusable
	toggleItemExpansion(listItem: HTMLElement) {
		const targetDetails = listItem.querySelector('.expandedDetails');
		const iframe = document.getElementById('eventPreviewFrame') as HTMLIFrameElement | null;
		const body = document.body;
		if (!targetDetails || !iframe || !body) return;

		const isCurrentlyVisible = !targetDetails.classList.contains('hidden');
		const expandTarget = !isCurrentlyVisible; // True if we are about to expand this item

		// First, collapse all *other* items and hide iframe if another item was open
		document.querySelectorAll('li[data-url][role="button"][aria-expanded="true"]').forEach((expandedLi) => {
			if (expandedLi !== listItem) {
				const details = expandedLi.querySelector('.expandedDetails');
				if (details) {
					details.classList.add('hidden');
					expandedLi.setAttribute('aria-expanded', 'false'); // Update ARIA state
					if (expandedLi.classList.contains('editing')) {
						this.restoreFields(expandedLi as HTMLElement); // Cast needed as querySelectorAll returns Element
					}
				}
				// Hide iframe if collapsing another item
				iframe.classList.add('hidden');
				iframe.removeAttribute('src');
				// Remove body class if collapsing another item while one is open
				body.classList.remove('iframe-visible');
			}
		});

		// Now, handle the target item
		if (expandTarget) {
			// Expand the target one
			targetDetails.classList.remove('hidden');
			listItem.setAttribute('aria-expanded', 'true'); // Update ARIA state

			// Update and show iframe
			const url = listItem.dataset.url ? decodeURIComponent(listItem.dataset.url) : '';
			if (url) {
				iframe.src = `/api/proxy-page?url=${encodeURIComponent(url)}`;
				iframe.classList.remove('hidden'); // Make iframe visible
				body.classList.add('iframe-visible'); // Add class to body to trigger layout shift
			}
		} else {
			// Collapse the target one (if it was already open)
			if (listItem.classList.contains('editing')) {
				this.restoreFields(listItem);
			}
			targetDetails.classList.add('hidden');
			listItem.setAttribute('aria-expanded', 'false'); // Update ARIA state

			// Hide iframe
			iframe.classList.add('hidden');
			iframe.removeAttribute('src');
			body.classList.remove('iframe-visible'); // Remove class from body
		}
	},

	// Simple helper to restore original fields
	restoreFields(item: HTMLElement, keepValues = false) {
		try {
			if (!keepValues && item.dataset.originals) {
				const originals = JSON.parse(item.dataset.originals);
				item.querySelectorAll('.edit-input').forEach((input) => {
					const inputElement = input as HTMLTextAreaElement;
					const field = document.createElement('span');
					field.className = 'editable';
					if (inputElement.dataset.field) {
						field.dataset.field = inputElement.dataset.field;
						field.textContent = originals[inputElement.dataset.field] || '';
					}
					inputElement.replaceWith(field);
				});
			} else {
				// Keep edited values but convert back to spans
				item.querySelectorAll('.edit-input').forEach((input) => {
					const inputElement = input as HTMLTextAreaElement;
					const field = document.createElement('span');
					field.className = 'editable';
					if (inputElement.dataset.field) {
						field.dataset.field = inputElement.dataset.field;
						field.textContent = inputElement.value;
					}
					inputElement.replaceWith(field);
				});
			}

			// Reset UI state
			const editBtn = item.querySelector('.edit-mode-btn');
			if (editBtn) editBtn.textContent = 'Edit';
			item.classList.remove('editing');
			item.querySelector('.cancel-edit')?.remove();
			delete item.dataset.originals;
		} catch (e) {
			console.error('Error restoring fields:', e);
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
	createSection(title: string, entries: LinkEntry[], dateObj: Date | null = null, expandedUrls: Set<string> | null = null): HTMLElement {
		const section = document.createElement('li');
		section.className = 'day-section';

		const dateLabel = dateObj
			? dateObj.toLocaleDateString(undefined, {
					weekday: 'long',
					month: 'long',
					day: 'numeric',
					year: dateObj.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
				})
			: title;

		// New elegant date divider: lines on either side of the date text
		section.innerHTML = `
			<div class="flex items-center my-6">
				<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
				<span class="mx-4 text-xs text-neutral-500 dark:text-neutral-400">${dateLabel}</span>
				<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
			</div>
			<ul class="events-container space-y-3"></ul>
		`;

		const container = section.querySelector('.events-container');
		if (container) {
			entries.forEach((entry) => {
				const card = this.renderEventCard(entry);
				container.appendChild(card);
				const entryUrl = entry.url;
				// Restore expanded state by removing 'hidden' class
				if (entryUrl && expandedUrls && expandedUrls.has(entryUrl)) {
					card.querySelector('.expandedDetails')?.classList.remove('hidden');
				}
			});
		}

		return section;
	},
};

// At the end of the file, add the export statement
export { UI };
