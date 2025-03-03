import { normalizeEventUrl, isValidUrl, compareUrls, getDomain, getFavicon } from './url-utils.js';

const API = {
	async request(endpoint, options = {}, retries = 3) {
		// Add default headers for JSON content
		const defaultOptions = {
			headers: {
				'Content-Type': 'application/json',
			},
		};

		// Merge options
		options = { ...defaultOptions, ...options };

		try {
			const res = await fetch(`/api/${endpoint}`, options);
			if (!res.ok) {
				// Handle 429 Too Many Requests specifically
				if (res.status === 429) {
					const retryAfter = res.headers.get('Retry-After') || 1;
					if (retries > 0) {
						await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
						return this.request(endpoint, options, retries - 1);
					}
				}

				const error = await res.json();
				throw new Error(error.details || 'Request failed');
			}
			return await res.json();
		} catch (error) {
			if (retries > 0 && error.name === 'TypeError') {
				// Only retry on network errors
				await new Promise((resolve) => setTimeout(resolve, 1000));
				return this.request(endpoint, options, retries - 1);
			}
			throw error;
		}
	},

	get: async (retries = 3) => {
		try {
			const response = await API.request('links');
			// Add validation for the response structure
			if (response && response.success && Array.isArray(response.entries)) {
				return response.entries;
			}
			throw new Error('Invalid response format from server');
		} catch (error) {
			if (retries > 0) {
				await new Promise((resolve) => setTimeout(resolve, 1000));
				return API.get(retries - 1);
			}
			throw error;
		}
	},
	post: (url) => {
		return API.request('links', {
			method: 'POST',
			body: JSON.stringify({ url }),
		});
	},
	delete: async (url) => {
		const encodedUrl = encodeURIComponent(url);
		const response = await API.request('links', {
			method: 'DELETE',
			body: JSON.stringify({ url: encodedUrl }),
		});

		if (!response.success && !response.entries) {
			throw new Error(response.error || 'Failed to delete link');
		}

		return response;
	},
	analyze: async (url) => {
		const response = await fetch('/api/analyze', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ url }),
		});
		const data = await response.json();
		if (!data.success) {
			throw new Error(data.error || 'Analysis failed');
		}
		return data.entries;
	},
	clearAll: async () => {
		const response = await API.request('links/clear', { method: 'POST' });
		if (!response.success) {
			throw new Error(response.error || 'Failed to clear all links');
		}
		return response.entries;
	},
	forceClear: async () => {
		const response = await API.request('links/force-clear', { method: 'POST' });
		if (!response.success) {
			throw new Error(response.error || 'Failed to force clear all links');
		}
		return response.entries || [];
	},
	update: async (url, updates) => {
		const response = await API.request('links', {
			method: 'PATCH',
			body: JSON.stringify({ url, updates }),
		});

		if (!response.success) {
			throw new Error(response.error || 'Failed to update event');
		}

		return response;
	},
};

function createLocalDate(dateStr) {
	// Handle formatted dates like "Sat, May 17, 2025"
	if (dateStr && dateStr.includes(',')) {
		// Try to parse using Date constructor
		const parsed = new Date(dateStr);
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

function initTheme() {
	const themeToggle = document.getElementById('themeToggle');
	if (!themeToggle) return;

	const updateTheme = (isDark) => {
		document.documentElement.classList.toggle('dark', isDark);
		themeToggle.textContent = isDark ? '☀️' : '🌙';
		localStorage.theme = isDark ? 'dark' : 'light';
	};

	themeToggle.addEventListener('click', () => {
		const isDark = !document.documentElement.classList.contains('dark');
		updateTheme(isDark);
	});

	// Set initial state
	updateTheme(document.documentElement.classList.contains('dark'));
}

// Add new parser handling structure
const Parsers = {
	getParser(url) {
		try {
			const { hostname } = new URL(url);
			return hostname.includes('instagram.com') ? 'instagram' : 'default';
		} catch {
			return 'default';
		}
	},

	applyParser(parserType, data) {
		switch (parserType) {
			case 'instagram':
				return this.instagramParser(data);
			default:
				return this.defaultParser(data);
		}
	},

	instagramParser: (jsonData) => {
		// Simplified version of the backend parser
		const caption = jsonData.caption?.text || '';
		return {
			title: caption.split('\n')[0] || 'Instagram Event',
			date: jsonData.taken_at ? new Date(jsonData.taken_at * 1000).toISOString().split('T')[0] : 'Date TBD',
			location: (caption.match(/📍([^\n]+)/) || [])[1] || 'Location TBD',
		};
	},

	defaultParser: (document) => {
		// Existing default parsing logic
	},
};

// Update input validation handler
function handleInputValidation() {
	const input = document.getElementById('linkInput');
	const submitBtn = document.querySelector('form button[type="submit"]');
	if (!input || !submitBtn) return;

	submitBtn.disabled = !isValidUrl(input.value.trim());
}

// Update the analysis flow to use parsers
async function handleSubmit(e) {
	e.preventDefault();
	const submitBtn = document.querySelector('form button[type="submit"]');
	if (submitBtn.disabled) return;

	let url = document.getElementById('linkInput').value.trim();
	url = normalizeEventUrl(url);

	if (!url) return;

	try {
		// First add the link and update UI immediately
		const entries = await API.post(url);
		UI.updateList(entries);
		UI.clearInput();
		UI.showStatusMessage('Analyzing event details...');

		// Modified analysis call
		try {
			const parserType = Parsers.getParser(url);
			const parser = Parsers.applyParser(parserType, url);
			// Update API.analyze to pass parser information
			const updatedEntries = await API.analyze(url);
			UI.updateList(updatedEntries);
			UI.showStatusMessage('Analysis complete');
		} catch (error) {
			UI.showError(error.message);
			// Always refresh the list when analysis fails
			await UI.refreshList();
		}
	} catch (error) {
		UI.showError(error.message);
	}
}

async function handleDelete(url) {
	try {
		UI.showStatusMessage('Deleting event...');
		const response = await API.delete(url);

		if (response.entries) {
			UI.updateList(response.entries);
			UI.showStatusMessage('Event deleted');
		} else {
			console.error('No entries returned after deletion');
			await UI.refreshList();
		}
	} catch (error) {
		UI.showError(error.message);
		await UI.refreshList();
	}
}

// Replace the existing clearAllBtn onclick handler with this function
async function handleClearAll() {
	const btn = document.getElementById('clearAllBtn');
	if (!confirm('Are you sure you want to clear all events?')) return;

	try {
		UI.toggleLoading(btn, true);
		UI.showStatusMessage('Clearing all links...');
		const entries = await API.clearAll();
		UI.updateList(entries || []);
		UI.showStatusMessage('All links cleared');
	} catch (error) {
		UI.showError(error.message || 'Failed to clear all links');
	} finally {
		UI.toggleLoading(btn, false);
	}
}

async function handlePaste() {
	const input = document.getElementById('linkInput');

	try {
		// Modern browsers with Clipboard API support
		if (navigator.clipboard?.readText) {
			const text = await navigator.clipboard.readText();
			handlePastedText(text);
			return;
		}

		// Fallback for Firefox and older browsers
		const pasteField = document.createElement('textarea');
		pasteField.style.position = 'fixed';
		pasteField.style.opacity = 0;
		document.body.appendChild(pasteField);
		pasteField.focus();

		// Attempt programmatic paste
		document.execCommand('paste');
		await new Promise((resolve) => setTimeout(resolve, 50));

		handlePastedText(pasteField.value);
		document.body.removeChild(pasteField);
	} catch (error) {
		console.error('Paste failed:', error);
		UI.showError('Paste failed. Use keyboard shortcut (Ctrl+V)');
	}
}

function handlePastedText(text) {
	const input = document.getElementById('linkInput');
	if (!text) {
		UI.showStatusMessage('Clipboard is empty');
		return;
	}

	input.value = text;
	input.focus();
	UI.showStatusMessage('Pasted from clipboard');

	// Simple URL validation
	try {
		new URL(text);
	} catch {
		UI.showStatusMessage('Pasted text is not a valid URL', true);
	}
}

// Simple dialog setup
function setupDialog(dialogId, triggerButtonId) {
	const dialog = document.getElementById(dialogId);
	const trigger = document.getElementById(triggerButtonId);
	if (!dialog || !trigger) return;

	// Show dialog when trigger is clicked
	trigger.addEventListener('click', () => {
		// Sync dark mode state before showing dialog
		const isDarkMode = document.documentElement.classList.contains('dark');
		if (isDarkMode) {
			dialog.classList.add('dark');
		} else {
			dialog.classList.remove('dark');
		}
		dialog.showModal();
		// The animation is handled by the CSS class in dialog[open]
		// No need for manual animation here as it's already applied via CSS
	});

	// Close dialog when clicking backdrop
	dialog.addEventListener('click', (e) => {
		if (e.target === dialog) dialog.close();
	});

	// Handle escape key
	dialog.addEventListener('cancel', (e) => {
		e.preventDefault();
		dialog.close();
	});
}

function showImagePreview(imageUrl, title) {
	const dialog = document.querySelector('.image-dialog');
	const img = dialog?.querySelector('img');
	if (!dialog || !img) return;

	// Show dialog immediately with loading state
	dialog.classList.add('loading');
	dialog.showModal();

	// Hide the image until loaded
	img.style.opacity = '0';

	// Set up the load event before setting the src
	img.onload = () => {
		// Remove loading class and show the image
		dialog.classList.remove('loading');
		img.style.opacity = '1';
	};

	img.onerror = () => {
		dialog.classList.remove('loading');
		img.alt = 'Failed to load image';
		img.style.opacity = '1';
	};

	// Set the image properties
	img.alt = title || 'Event preview';
	img.src = `/api/proxy?url=${encodeURIComponent(imageUrl)}`;
}

// Function to properly close the image dialog
function closeImageDialog() {
	const dialog = document.querySelector('.image-dialog');
	const img = dialog?.querySelector('img');
	if (!dialog) return;

	dialog.close();

	// Clear the image source after closing the dialog
	// This prevents the old image from showing when reopening
	if (img) {
		// Slight delay to ensure dialog is closed first
		setTimeout(() => {
			img.src = '';
			img.style.opacity = '0';
		}, 50);
	}
}

// Update initialization
document.addEventListener('DOMContentLoaded', async () => {
	initTheme();

	// Set initial theme state for dialogs
	const isDark = document.documentElement.classList.contains('dark');
	const dialogs = document.querySelectorAll('dialog');
	dialogs.forEach((dialog) => {
		dialog.classList.toggle('dark', isDark);
	});

	// Load existing links on page load
	try {
		UI.showStatusMessage('Loading saved events...');
		const entries = await API.get();
		UI.updateList(entries);
		if (entries.length > 0) {
			UI.showStatusMessage(`Loaded ${entries.length} event${entries.length === 1 ? '' : 's'}`);
		}
	} catch (error) {
		console.error('Failed to load saved events:', error);
		UI.showError('Failed to load saved events');
	}

	// Add hidden textarea fallback
	const fallbackPaste = document.createElement('textarea');
	fallbackPaste.style.position = 'fixed';
	fallbackPaste.style.opacity = 0;
	document.body.appendChild(fallbackPaste);

	fallbackPaste.addEventListener('paste', (e) => {
		const text = e.clipboardData.getData('text/plain');
		document.getElementById('linkInput').value = text;
		fallbackPaste.blur();
	});

	// Add input validation
	const linkInput = document.getElementById('linkInput');
	linkInput.addEventListener('input', handleInputValidation);
	handleInputValidation(); // Initial check

	// Setup dialogs
	setupDialog('infoDialog', 'infoButton');

	// Setup image preview dialog
	const imageDialog = document.querySelector('.image-dialog');
	if (imageDialog) {
		imageDialog.addEventListener('click', (e) => {
			if (!e.target.closest('img')) {
				closeImageDialog();
			}
		});

		// Handle escape key for image dialog
		imageDialog.addEventListener('cancel', (e) => {
			e.preventDefault();
			closeImageDialog();
		});
	}

	// Add event listener for form submission
	const linkForm = document.getElementById('linkForm');
	if (linkForm) {
		linkForm.addEventListener('submit', (e) => {
			e.preventDefault();
			handleSubmit(e);
		});
	}

	// Add event listener for Clear All button
	const clearAllBtn = document.getElementById('clearAllBtn');
	if (clearAllBtn) {
		clearAllBtn.addEventListener('click', (e) => {
			e.preventDefault();
			handleClearAll();
		});
	}

	// Add event listeners for paste button
	const pasteButton = document.getElementById('pasteButton');
	if (pasteButton) {
		pasteButton.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			handlePaste();
		});
		pasteButton.addEventListener('touchend', (e) => {
			e.preventDefault();
			e.stopPropagation();
			handlePaste();
		});
	}
});

// Update the renderLink function to use imported getFavicon
function renderLink(link) {
	const li = document.createElement('li');
	const faviconUrl = getFavicon(link.url);

	li.innerHTML = `
        <div class="link-header">
            <div class="favicon-container">
                <img src="${faviconUrl}"
                     alt="Website icon"
                     class="favicon"
                     onerror="this.remove()">
            </div>

            <a href="${link.url}"
               target="_blank"
               rel="noopener"
               class="link-title">
                ${link.title || link.url}
            </a>

            <button class="remove-btn"
                    data-url="${link.url}"
                    aria-label="Remove link">
                ×
            </button>
        </div>

        ${link.description ? `<p class="link-description">${link.description}</p>` : ''}

        ${
					link.date !== 'Date TBD'
						? `
            <div class="metadata">
                <span class="date-icon">📅</span>
                ${link.date}
            </div>
        `
						: ''
				}`;

	li.querySelector('.remove-btn').addEventListener('click', () => {
		removeLink(link.url);
	});

	return li;
}
