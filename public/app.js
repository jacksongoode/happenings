import { normalizeEventUrl, isValidUrl, compareUrls, getDomain, getFavicon } from './helpers.js';
import { API } from './api.js';
import { UI } from './ui.js';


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

	trigger.addEventListener('click', () => {
		const isDarkMode = document.documentElement.classList.contains('dark');
		dialog.classList.toggle('dark', isDarkMode);
		dialog.showModal();
	});

	dialog.addEventListener('click', (e) => {
		if (e.target === dialog) dialog.close();
	});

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

// At the end of the file, add initialization to reattach event listeners

document.addEventListener('DOMContentLoaded', () => {
	// Initialize theme
	initTheme();

	// Attach event handler for form submission
	const form = document.getElementById('linkForm');
	if (form) {
		form.addEventListener('submit', handleSubmit);
	}

	// Attach input validation for URL input
	const input = document.getElementById('linkInput');
	if (input) {
		input.addEventListener('input', handleInputValidation);
	}

	// Attach paste button event
	const pasteBtn = document.getElementById('pasteButton');
	if (pasteBtn) {
		pasteBtn.addEventListener('click', handlePaste);
	}

	// Setup info dialog trigger
	const infoBtn = document.getElementById('infoButton');
	if (infoBtn) {
		setupDialog('infoDialog', 'infoButton');
	}

	// Attach clear all button event
	const clearAllBtn = document.getElementById('clearAllBtn');
	if (clearAllBtn) {
		clearAllBtn.addEventListener('click', handleClearAll);
	}

	// Optionally, you might want to trigger an initial refresh of the event list
	// if (typeof UI !== 'undefined' && UI.refreshList) {
	//   UI.refreshList();
	// }
});

// At the very end of the file, after all other code
initTheme();

// At the end of the file, before the DOMContentLoaded event listeners
export { handleDelete, showImagePreview, closeImageDialog };
