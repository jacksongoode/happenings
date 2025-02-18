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
			return await API.request('links');
		} catch (error) {
			if (retries > 0) {
				await new Promise((resolve) => setTimeout(resolve, 1000));
				return API.get(retries - 1);
			}
			throw error;
		}
	},
	post: (url) =>
		API.request('links', {
			method: 'POST',
			body: JSON.stringify({ url }),
		}),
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
	clearAll: () => API.request('links/clear', { method: 'POST' }),
	forceClear: () => API.request('links/force-clear', { method: 'POST' }),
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
	const [year, month, day] = dateStr.split('-').map(Number);
	return new Date(year, month - 1, day); // Create date in local timezone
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
		const loadingClass = isLoading ? 'loading' : '';

		// Helper function for loading states with specific widths
		const loadingField = (content, width = '180px') =>
			isLoading ? `<div class="loading-placeholder meta-placeholder" style="width: ${width}"></div>` : content;

		const location = details.location || 'Location TBD';
		const mapLink = location !== 'Location TBD' ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}` : '';
		const locationDisplay = mapLink ? `<a href="${mapLink}" target="_blank" rel="noopener noreferrer">${location}</a>` : location;

		const li = document.createElement('li');
		li.className = `linkItem ${loadingClass}`;
		li.dataset.url = encodeURIComponent(url);

		li.innerHTML = `
			<div class="linkContent">
				<div class="linkDetails">
					<h3>${isLoading ? '<div class="loading-placeholder title-placeholder"></div>' : `<span class="editable" data-field="title">${details.title || new URL(url).hostname}</span>`}</h3>
					<div class="eventMeta">
						${loadingField(details.date !== 'Date TBD' ? `<span>${details.date}</span> • ` : '')}
						${loadingField(details.time !== 'No specific time' ? `<span>${details.time}</span> • ` : '')}
						${loadingField(`<span>${details.location?.split(',')[0] || 'Location TBD'}</span>`)}
					</div>
				</div>
				<div class="buttonGroup">
					<img src="${faviconUrl}" alt="" class="favicon">
					<button class="delete-btn" aria-label="Delete event">×</button>
				</div>
			</div>
			<div class="expandedDetails">
				${
					!isLoading
						? `
					${
						details.date
							? `
					<div class="info-row">
						<label>Date</label>
						<span class="editable" data-field="date">${details.date}</span>
					</div>
					`
							: ''
					}
					${
						details.time
							? `
					<div class="info-row">
						<label>Time</label>
						<span class="editable" data-field="time">${details.time}</span>
					</div>
					`
							: ''
					}
					${
						details.location
							? `
					<div class="info-row">
						<label>Location</label>
						<span class="editable" data-field="location">${details.location}</span>
					</div>
					`
							: ''
					}
					${
						details.price
							? `
					<div class="info-row">
						<label>Price</label>
						<span class="editable" data-field="price">${details.price}</span>
					</div>
					`
							: ''
					}
					${
						details.organizer
							? `
					<div class="info-row">
						<label>Organizer</label>
						<span class="editable" data-field="organizer">${details.organizer}</span>
					</div>
					`
							: ''
					}
					${
						details.description
							? `
					<div class="info-row">
						<label>Details</label>
						<span class="editable" data-field="description">${details.description}</span>
					</div>
					`
							: ''
					}
				`
						: `
				<div class="loading-state">
					<div class="loading-placeholder" style="width: 70%"></div>
					<div class="loading-placeholder" style="width: 85%"></div>
					<div class="loading-placeholder" style="width: 60%"></div>
				</div>
				`
				}
				<div class="info-row">
					<label>URL</label>
					<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>
				</div>
			</div>
		`;

		// Existing event listeners for linkContent and delete-btn
		const linkContent = li.querySelector('.linkContent');
		if (linkContent) {
			linkContent.addEventListener('click', (e) => {
				// Don't trigger if clicking delete button
				if (!e.target.closest('.buttonGroup')) {
					this.handleItemClick(e, encodeURIComponent(url));
				}
			});
		}

		const deleteBtn = li.querySelector('.delete-btn');
		if (deleteBtn) {
			deleteBtn.addEventListener('click', () => handleDelete(url));
		}

		// NEW: Attach in-place editing for elements with class 'editable'
		const editableElements = li.querySelectorAll('.editable');
		editableElements.forEach((editable) => {
			editable.addEventListener('click', function (e) {
				e.stopPropagation();
				if (this.classList.contains('editing')) return;

				// Clear any existing editor before starting a new one
				UI.clearActiveEditor();

				const currentText = this.innerText;
				const field = this.dataset.field;
				let input;

				// Use textarea for multiline fields (description and location)
				if (field === 'description' || field === 'location') {
					input = document.createElement('textarea');
					input.style.height = this.offsetHeight + 'px';
					input.style.width = '100%';
					input.addEventListener('input', function () {
						this.style.height = '0';
						this.style.height = this.scrollHeight + 'px';
					});
				} else {
					input = document.createElement('input');
					input.type = 'text';
				}

				input.value = currentText;
				input.className = 'edit-input';

				// Store reference to current editor
				UI._activeEditor = {
					element: this,
					originalText: currentText,
				};

				const handleSave = async () => {
					const newValue = input.value.trim();
					if (!newValue) {
						UI.showStatusMessage('Cannot save empty value', true);
						UI.clearActiveEditor();
						return;
					}

					saveBtn.disabled = true;
					input.disabled = true;

					try {
						const response = await API.update(url, { [field]: newValue });
						this.innerHTML = newValue;
						UI.showStatusMessage('Changes saved successfully');
						if (response.entries) {
							UI.updateList(response.entries);
						}
					} catch (error) {
						UI.showStatusMessage('Failed to save changes', true);
						UI.clearActiveEditor();
					}

					UI._activeEditor = null;
				};

				const handleCancel = () => {
					UI.clearActiveEditor();
				};

				// Create buttons container
				const buttonsWrapper = document.createElement('div');
				buttonsWrapper.className = 'edit-buttons';

				// Save button
				const saveBtn = document.createElement('button');
				saveBtn.innerHTML = '✓';
				saveBtn.title = 'Save changes';
				saveBtn.className = 'edit-btn save-btn';
				buttonsWrapper.appendChild(saveBtn);

				// Cancel button
				const cancelBtn = document.createElement('button');
				cancelBtn.innerHTML = '×';
				cancelBtn.title = 'Cancel editing';
				cancelBtn.className = 'edit-btn cancel-btn';
				buttonsWrapper.appendChild(cancelBtn);

				const wrapper = document.createElement('div');
				wrapper.className = 'edit-wrapper';
				wrapper.appendChild(input);
				wrapper.appendChild(buttonsWrapper);

				this.innerHTML = '';
				this.appendChild(wrapper);
				this.classList.add('editing');
				input.focus();

				input.addEventListener('blur', (ev) => {
					// If the newly focused element is not within the edit wrapper, cancel the editing
					if (!wrapper.contains(ev.relatedTarget)) {
						handleCancel();
					}
				});

				saveBtn.addEventListener('click', (ev) => {
					ev.stopPropagation();
					handleSave();
				});

				cancelBtn.addEventListener('click', (ev) => {
					ev.stopPropagation();
					handleCancel();
				});

				// Also save on Enter key (except for textarea)
				if (field !== 'description') {
					input.addEventListener('keyup', (ev) => {
						if (ev.key === 'Enter') {
							handleSave();
						} else if (ev.key === 'Escape') {
							handleCancel();
						}
					});
				}
			});
		});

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
				undatedEntries.push(entry);
			}
		});

		// Sort dated entries by date
		datedEntries.sort((a, b) => {
			const dateA = createLocalDate(a.details.date);
			const dateB = createLocalDate(b.details.date);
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
				const eventDate = createLocalDate(entry.details.date);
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

		// Render dated entries with collapsible sections
		const datedGroups = groupEntries(datedEntries);
		datedGroups.forEach((group) => {
			const section = document.createElement('li');
			section.className = 'day-section';

			const dateLabel = group.date.toLocaleDateString(undefined, {
				weekday: 'long',
				month: 'long',
				day: 'numeric',
				year: group.date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
			});

			section.innerHTML = `
				<div class="day-divider" data-count="${group.entries.length}">
					<span class="day-label">
						${dateLabel}
						<span class="event-count" style="display: none;">(${group.entries.length})</span>
					</span>
				</div>
				<ul class="events-container"></ul>
			`;

			const container = section.querySelector('.events-container');
			group.entries.forEach((entry) => {
				const card = this.renderEventCard(entry);
				container.appendChild(card);

				// Restore expanded state if needed
				if (expandedUrls.has(entry.url)) {
					const details = card.querySelector('.expandedDetails');
					if (details) {
						details.classList.add('visible');
					}
				}
			});

			// Add click handler for the divider
			const divider = section.querySelector('.day-divider');
			if (divider) {
				divider.addEventListener('click', (e) => this.toggleDate(e));
			}

			list.appendChild(section);
		});

		// Add undated entries section
		if (undatedEntries.length > 0) {
			const section = document.createElement('li');
			section.className = 'day-section';

			section.innerHTML = `
				<div class="day-divider" data-count="${undatedEntries.length}" data-date="Undated Events">
					<span class="day-label">Undated Events</span>
				</div>
				<ul class="events-container"></ul>
			`;

			const container = section.querySelector('.events-container');
			undatedEntries.forEach((entry) => {
				const card = this.renderEventCard(entry);
				container.appendChild(card);

				// Restore expanded state if needed
				if (expandedUrls.has(entry.url)) {
					const details = card.querySelector('.expandedDetails');
					if (details) {
						details.classList.add('visible');
					}
				}
			});

			// Add click handler for the divider
			const divider = section.querySelector('.day-divider');
			if (divider) {
				divider.addEventListener('click', (e) => this.toggleDate(e));
			}

			list.appendChild(section);
		}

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

const Theme = {
	mediaQuery: window.matchMedia('(prefers-color-scheme: dark)'),

	getPreferredTheme() {
		const saved = localStorage.getItem('theme');
		if (saved === 'system' || !saved) {
			return this.mediaQuery.matches ? 'dark' : 'light';
		}
		return saved;
	},

	setTheme(theme) {
		const actualTheme = theme === 'system' ? (this.mediaQuery.matches ? 'dark' : 'light') : theme;
		document.documentElement.setAttribute('data-theme', actualTheme);
		localStorage.setItem('theme', theme);
		this.updateToggleButton(actualTheme);
	},

	updateToggleButton(theme) {
		const themeToggle = document.getElementById('themeToggle');
		if (themeToggle) {
			themeToggle.textContent = theme === 'light' ? '🌙' : '☀️';
			themeToggle.setAttribute('title', `Switch to ${theme === 'light' ? 'dark' : 'light'} mode`);
		}
	},

	toggle() {
		const currentTheme = localStorage.getItem('theme') || 'system';
		const newTheme = currentTheme === 'light' ? 'dark' : 'light';
		this.setTheme(newTheme);
	},

	handleSystemThemeChange(e) {
		if (localStorage.getItem('theme') === 'system') {
			this.setTheme('system');
		}
	},

	init() {
		// Set initial theme
		const theme = this.getPreferredTheme();
		this.setTheme(theme);

		// Add system theme change listener
		this.mediaQuery.addEventListener('change', (e) => this.handleSystemThemeChange(e));

		// Set up toggle button
		const themeToggle = document.getElementById('themeToggle');
		if (themeToggle) {
			themeToggle.onclick = () => this.toggle();
		}
	},
};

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
		UI.updateList(entries);
		UI.showStatusMessage('All links cleared');
	} catch (error) {
		UI.showError(error.message);
	} finally {
		UI.toggleLoading(btn, false);
	}
}

// Add new handler function
async function handleForceClear() {
	if (!confirm('WARNING: This will completely reset the database!\nAre you absolutely sure?')) return;
	const btn = document.getElementById('forceClearBtn');

	try {
		UI.toggleLoading(btn, true);
		UI.showStatusMessage('Nuclear option engaged...');
		await API.forceClear();
		UI.showStatusMessage('Database obliterated');
		UI.updateList([]);
	} catch (error) {
		UI.showError(error.message);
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

// Update the initialization code
document.addEventListener('DOMContentLoaded', async () => {
	Theme.init();
	document.getElementById('linkForm').onsubmit = handleSubmit;
	document.getElementById('clearAllBtn').onclick = handleClearAll;
	document.getElementById('forceClearBtn').onclick = handleForceClear;
	document.getElementById('pasteButton').onclick = handlePaste;

	// Add touch event listener for mobile
	document.getElementById('pasteButton').addEventListener('touchend', (e) => {
		e.preventDefault(); // Prevent mouse event emulation
		handlePaste();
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
				}
    `;

	return li;
}
