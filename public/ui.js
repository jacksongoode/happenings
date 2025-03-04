import { getFavicon } from './helpers.js';
import { handleDelete, showImagePreview } from './app.js';
import { API } from './api.js';

function createLocalDate(dateStr) {
	// Handle formatted dates like "Sat, Feb 1, 2025" or "Sat, Feb 1, 2025 - Sun, Feb 16, 2025"
	if (dateStr && dateStr.includes(',')) {
		// If it's a range, use the first date
		const firstDate = dateStr.split(' - ')[0];
		// Try to parse using Date constructor
		const parsed = new Date(firstDate);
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

const UI = {
	_statusTimeout: null,
	_activeEditor: null,

	renderEventCard(entry) {
		const url = typeof entry.url === 'string' ? entry.url : entry.url?.url;
		if (!url) return '';

		const faviconUrl = getFavicon(url);
		const details = entry.details || {};
		const isLoading = !entry.details;

		const li = document.createElement('li');
		li.className = `bg-neutral-100/20 dark:bg-neutral-800/20 border border-neutral-200/30 dark:border-neutral-700/30 rounded-md overflow-hidden transition-colors ${
			isLoading ? 'animate-pulse' : ''
		}`;
		li.dataset.url = encodeURIComponent(url);

		li.innerHTML = `
			<div class="flex justify-between items-center p-4 cursor-pointer">
				<div class="flex items-center gap-4 min-w-0">
					<img src="${faviconUrl}" alt="" class="w-6 h-6 rounded-sm object-contain shrink-0">
					<div class="min-w-0">
						<h3 class="text-sm truncate">
							${
								isLoading
									? '<div class="h-5 bg-neutral-200 dark:bg-neutral-700 rounded-sm w-48"></div>'
									: `<span class="editable" data-field="title">${details.title || new URL(url).hostname}</span>`
							}
						</h3>
						<div class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
							${
								isLoading
									? '<div class="h-4 bg-neutral-200 dark:bg-neutral-700 rounded-sm w-32"></div>'
									: `${details.date !== 'Date TBD' ? `<span>${details.date}</span> • ` : ''}
									${details.time !== 'No specific time' ? `<span>${details.time}</span> • ` : ''}
									<span>${details.location?.split(',')[0] || 'Location TBD'}</span>`
							}
						</div>
					</div>
				</div>
				<div class="flex items-center gap-2 ml-4">
					${
						details.image
							? `
					<button
						class="preview-btn p-1.5 text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 rounded-sm transition-colors cursor-pointer"
						style="cursor:pointer;"
						aria-label="Preview image"
					>
						📷
					</button>`
							: ''
					}
					<button
						class="delete-btn p-1.5 text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 rounded-sm transition-colors cursor-pointer"
						style="cursor:pointer;"
						aria-label="Delete event"
					>
						×
					</button>
				</div>
			</div>
			<div class="expandedDetails hidden transform -translate-y-2 opacity-0 transition-all duration-200 ease-out border-t border-neutral-200 dark:border-neutral-700 bg-neutral-100/50 dark:bg-neutral-800/50">
				${
					!isLoading
						? `
					<div class="p-4 space-y-3">
						${
							details.date
								? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Date</span>
								<span class="editable" data-field="date">${details.date}</span>
							</div>
						`
								: ''
						}
						${
							details.time
								? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Time</span>
								<span class="editable" data-field="time">${details.time}</span>
							</div>
						`
								: ''
						}
						${
							details.location
								? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Location</span>
								<span class="editable" data-field="location">${details.location}</span>
							</div>
						`
								: ''
						}
						${
							details.price
								? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Price</span>
								<span class="editable" data-field="price">${details.price}</span>
							</div>
						`
								: ''
						}
						${
							details.organizer
								? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Organizer</span>
								<span class="editable" data-field="organizer">${details.organizer}</span>
							</div>
						`
								: ''
						}
						${
							details.description
								? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Details</span>
								<span class="editable" data-field="description">${details.description}</span>
							</div>
						`
								: ''
						}
						<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
							<span class="text-gray-500 dark:text-gray-400">Site</span>
							<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline break-all">${url}</a>
						</div>
						<div class="flex justify-end mt-4">
							<button class="edit-mode-btn text-sm px-3 py-1.5 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-sm transition-colors">
								Edit
							</button>
						</div>
					</div>
				`
						: `
					<div class="p-4 space-y-4">
						<div class="h-4 bg-gray-200 dark:bg-gray-700 rounded-sm w-3/4 animate-pulse"></div>
						<div class="h-4 bg-gray-200 dark:bg-gray-700 rounded-sm w-1/2 animate-pulse"></div>
					</div>
				`
				}
			</div>
		`;

		// Toggle expanded details on click
		const linkContent = li.querySelector('div:first-child');
		if (linkContent) {
			linkContent.addEventListener('click', (e) => {
				// Avoid toggling when clicking the preview or delete buttons
				if (!e.target.closest('.delete-btn') && !e.target.closest('.preview-btn')) {
					const detailsEl = li.querySelector('.expandedDetails');
					detailsEl.classList.toggle('hidden');
					detailsEl.classList.toggle('opacity-0');
					detailsEl.classList.toggle('-translate-y-2');
					detailsEl.classList.toggle('border-transparent');
				}
			});
		}

		const deleteBtn = li.querySelector('.delete-btn');
		if (deleteBtn) {
			deleteBtn.addEventListener('click', () => handleDelete(url));
		}

		// Use the global image preview dialog via the helper function
		const previewBtn = li.querySelector('.preview-btn');
		if (previewBtn && details.image) {
			previewBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				showImagePreview(details.image, details.title);
			});
		}

		// Edit mode handler
		const editBtn = li.querySelector('.edit-mode-btn');
		if (editBtn) {
			editBtn.addEventListener('click', async (e) => {
				e.stopPropagation();
				const isEditing = li.classList.toggle('editing');

				if (isEditing) {
					editBtn.textContent = 'Save';
					const edits = {};

					// Convert all editable fields to textareas
					li.querySelectorAll('.editable').forEach((field) => {
						const original = field.textContent;
						const textarea = document.createElement('textarea');
						const styles = window.getComputedStyle(field);

						textarea.value = original;
						textarea.className = 'edit-input bg-transparent w-full resize-none border-0 p-0 focus:ring-0';
						textarea.dataset.field = field.dataset.field;

						// Match text dimensions exactly
						textarea.style.cssText = `
							height: ${styles.height};
							min-height: ${styles.height};
							line-height: ${styles.lineHeight};
							font-size: ${styles.fontSize};
							font-family: ${styles.fontFamily};
							overflow-y: hidden;
						`;

						field.replaceWith(textarea);
						edits[field.dataset.field] = original;
					});

					// Minimal cancel button
					const cancelBtn = document.createElement('button');
					cancelBtn.className = 'text-sm px-3 py-1.5 bg-neutral-100/30 dark:bg-neutral-800/30 rounded-sm ml-2';
					cancelBtn.textContent = 'Cancel';
					cancelBtn.addEventListener('click', (e) => {
						e.stopPropagation();
						li.classList.remove('editing');
						editBtn.textContent = 'Edit';
						cancelBtn.remove();

						// Restore original fields
						li.querySelectorAll('.edit-input').forEach((input) => {
							const field = document.createElement('span');
							field.className = 'editable';
							field.dataset.field = input.dataset.field;
							field.textContent = edits[input.dataset.field];
							input.replaceWith(field);
						});
					});
					editBtn.after(cancelBtn);
				} else {
					// Save changes
					const updates = {};
					li.querySelectorAll('.edit-input').forEach((input) => {
						updates[input.dataset.field] = input.value.trim();
					});

					try {
						editBtn.disabled = true;
						const response = await API.update(url, updates);
						UI.showStatusMessage('Changes saved successfully');
						if (response.entries) UI.updateList(response.entries);
					} catch (error) {
						UI.showStatusMessage('Failed to save changes', true);
					} finally {
						editBtn.disabled = false;
						editBtn.textContent = 'Edit';
						li.querySelector('.edit-mode-btn + button')?.remove();
					}
				}
			});
		}

		return li;
	},

	updateList(entries) {
		// Store expanded states before updating
		const expandedUrls = new Set();
		document.querySelectorAll('.expandedDetails.visible').forEach((details) => {
			const listItem = details.closest('.linkItem');
			if (listItem) {
				expandedUrls.add(decodeURIComponent(listItem.dataset.url));
			}
		});

		// Separate dated and undated entries
		const datedEntries = [];
		const undatedEntries = [];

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
			if (!a.details.date || a.details.date === 'Date TBD') return 1;
			if (!b.details.date || b.details.date === 'Date TBD') return -1;

			const dateA = createLocalDate(a.details.date);
			const dateB = createLocalDate(b.details.date);

			// If either date is invalid, push it to the end
			if (isNaN(dateA.getTime())) return 1;
			if (isNaN(dateB.getTime())) return -1;

			return dateA - dateB;
		});

		const list = document.getElementById('linkList');
		list.innerHTML = ''; // Clear the list

		// Group entries by date
		const groupEntries = (entries) => {
			const groups = [];
			let currentDate = null;
			let currentGroup = null;

			entries.forEach((entry) => {
				// Skip entries with invalid dates
				if (!entry.details.date || entry.details.date === 'Date TBD') {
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
				currentGroup.entries.push(entry);
			});
			return groups;
		};

		// Shared section creation logic
		const createSection = (title, entries, dateObj = null) => {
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
			entries.forEach((entry) => {
				const card = this.renderEventCard(entry);
				container.appendChild(card);
				if (expandedUrls.has(entry.url)) {
					card.querySelector('.expandedDetails')?.classList.add('visible');
				}
			});

			section.querySelector('.flex.items-center.my-6')?.addEventListener('click', this.toggleDate.bind(this));
			return section;
		};

		// Updated rendering flow
		if (undatedEntries.length > 0) {
			list.appendChild(createSection('Fetching details', undatedEntries));
		}

		const datedGroups = groupEntries(datedEntries);
		datedGroups.forEach((group) => {
			list.appendChild(createSection('', group.entries, group.date));
		});

		// Update clear all button visibility
		const clearAllBtn = document.getElementById('clearAllBtn');
		if (clearAllBtn) {
			clearAllBtn.style.display = entries.length ? 'block' : 'none';
		}
	},

	handleItemClick(event, url) {
		const listItem = document.querySelector(`[data-url="${url}"]`);
		if (!listItem) return;

		const detailsElement = listItem.querySelector('.expandedDetails');
		if (!detailsElement) return;

		// Prevent click from triggering if clicking delete button
		if (event.target.closest('.buttonGroup')) return;

		const wasVisible = detailsElement.classList.contains('visible');

		// Hide all other details first
		document.querySelectorAll('.expandedDetails.visible').forEach((el) => {
			if (el !== detailsElement) el.classList.remove('visible');
		});

		// Toggle this one
		detailsElement.classList.toggle('visible', !wasVisible);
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

	toggleLoading(element, isLoading) {
		element.classList.toggle('loading', isLoading);
	},

	clearInput() {
		document.getElementById('linkInput').value = '';
	},

	async refreshList() {
		try {
			const entries = await API.get();
			this.updateList(entries);
		} catch (error) {
			console.error('Failed to refresh list:', error);
			this.showError('Failed to refresh event list');
		}
	},

	toggleDate(event) {
		const divider = event.target.closest('.day-divider');
		if (!divider) return;

		const container = divider.parentElement.querySelector('.events-container');
		const isCollapsed = container.classList.toggle('collapsed');
		const eventCount = divider.querySelector('.event-count');

		// Only show count when collapsed
		eventCount.style.display = isCollapsed ? 'inline' : 'none';
	},

	clearActiveEditor() {
		if (this._activeEditor) {
			const { element, originalText } = this._activeEditor;
			element.innerHTML = originalText;
			element.classList.remove('editing');
			this._activeEditor = null;
		}
	},
};

// At the end of the file, add the export statement
export { UI };
