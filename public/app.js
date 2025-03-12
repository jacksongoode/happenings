import { normalizeEventUrl, isValidUrl, compareUrls, getDomain, getFavicon } from './helpers.js';
import { API } from './api.js';
import { UI } from './ui.js';
import { ThemeManager } from './theme.js';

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

// Input validation handler - only disables the submit button, no error messages while typing
function handleInputValidation() {
	const input = document.getElementById('linkInput');
	const submitBtn = document.querySelector('form button[type="submit"]');
	if (!input || !submitBtn) return;

	// Disable submit button for invalid URLs, but don't show any errors yet
	submitBtn.disabled = !isValidUrl(input.value.trim());
}

// Update the analysis flow to use parsers
async function handleSubmit(e) {
	e.preventDefault();
	// Get input and validate URL at submission time
	const input = document.getElementById('linkInput');
	const url = input.value.trim();
	// Validate URL on submission
	if (!isValidUrl(url)) {
		UI.showError('Please enter a valid URL');
		return;
	}
	const normalizedUrl = normalizeEventUrl(url);
	if (!normalizedUrl) {
		UI.showError('Could not process this URL');
		return;
	}

	try {
		// Get current entries
		const response = await API.get();
		const entries = Array.isArray(response) ? response : response?.entries || [];

		// Add loading entry to the top
		UI.updateList(sortEntries([{ url: normalizedUrl, details: null }, ...entries]));
		UI.showStatusMessage('Adding event...');

		const analysisResponse = await API.analyze(normalizedUrl);
		const newEntries = Array.isArray(analysisResponse) ? analysisResponse : analysisResponse?.entries || [];

		UI.updateList(sortEntries(newEntries));
		UI.clearInput();
		UI.showStatusMessage('Event added successfully');
	} catch (error) {
		UI.showError(error.message);
	}
}

async function handleDelete(url) {
	try {
		UI.showStatusMessage('Deleting event...');
		const response = await API.delete(url);
		const entries = Array.isArray(response) ? response : response?.entries || [];

		UI.updateList(sortEntries(entries));
		UI.showStatusMessage('Event deleted');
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
		UI.updateList(Array.isArray(entries) ? entries : []);
		UI.showStatusMessage('All links cleared');
	} catch (error) {
		UI.showError(error.message || 'Failed to clear all links');
	} finally {
		UI.toggleLoading(btn, false);
	}
}

// Sort entries by date before updating UI
function sortEntries(entries) {
	return [...entries].sort((a, b) => {
		const dateA = a.details?.sortDateTime || '9999-12-31T23:59:59';
		const dateB = b.details?.sortDateTime || '9999-12-31T23:59:59';
		return dateA.localeCompare(dateB);
	});
}

// Image preview handling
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
	if (img) {
		// Slight delay to ensure dialog is closed first
		setTimeout(() => {
			img.src = '';
			img.style.opacity = '0';
		}, 50);
	}
}

// Helper function to adjust textarea height to match content
function adjustTextareaHeight(textarea) {
	if (!textarea) return;
	textarea.style.height = 'auto';
	textarea.style.height = textarea.scrollHeight + 'px';
}

// Setup dialog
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

// Paste handling
async function handlePaste() {
	try {
		if (navigator.clipboard?.readText) {
			const text = await navigator.clipboard.readText();
			if (text) {
				document.getElementById('linkInput').value = text;
				UI.showStatusMessage('Pasted from clipboard');
				// Trigger validation after paste to enable/disable the submit button
				handleInputValidation();
			}
		}
	} catch (error) {
		console.error('Paste failed:', error);
	}
}

// Update initialization
document.addEventListener('DOMContentLoaded', async () => {
	ThemeManager.init();
	UI.initEventDelegation();

	// Set initial theme for dialogs
	const isDark = document.documentElement.classList.contains('dark');
	document.querySelectorAll('dialog').forEach((dialog) => {
		dialog.classList.toggle('dark', isDark);
	});

	// Load existing links
	try {
		UI.showStatusMessage('Loading saved events...');
		const response = await API.get();
		const entries = Array.isArray(response) ? response : response?.entries || [];
		UI.updateList(sortEntries(entries));
		if (entries.length > 0) {
			UI.showStatusMessage(`Loaded ${entries.length} event${entries.length === 1 ? '' : 's'}`);
		}
	} catch (error) {
		UI.showError('Failed to load saved events');
	}

	// Setup input validation
	const linkInput = document.getElementById('linkInput');
	linkInput.addEventListener('input', handleInputValidation);
	handleInputValidation();

	// Setup dialogs and event listeners
	setupDialog('infoDialog', 'infoButton');

	// Image dialog
	const imageDialog = document.querySelector('.image-dialog');
	if (imageDialog) {
		imageDialog.addEventListener('click', (e) => {
			if (!e.target.closest('img')) closeImageDialog();
		});
		imageDialog.addEventListener('cancel', (e) => {
			e.preventDefault();
			closeImageDialog();
		});
	}

	// Form submission
	document.getElementById('linkForm')?.addEventListener('submit', handleSubmit);

	// Clear all button
	document.getElementById('clearAllBtn')?.addEventListener('click', handleClearAll);

	// Paste button
	const pasteButton = document.getElementById('pasteButton');
	if (pasteButton) {
		pasteButton.addEventListener('click', handlePaste);
	}
});

// Export functions needed by UI.js
export { handleDelete, showImagePreview, closeImageDialog, sortEntries };
