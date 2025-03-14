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

	// Disable submit button for invalid URLs, but don't show any errors ye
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
		// Slight delay to ensure dialog is closed firs
		setTimeout(() => {
			img.src = '';
			img.style.opacity = '0';
		}, 50);
	}
}

// Helper function to adjust textarea height to match conten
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

// User state
let currentUser = { username: 'anonymous', isAuthenticated: false };

// Authentication functions
async function initializeAuth() {
	try {
		currentUser = await API.getUser();
		updateUserInterface();
	} catch (error) {
		console.error('Error getting user info:', error);
	}
}

function updateUserInterface() {
	const userButton = document.getElementById('userButton');
	if (!userButton) return;

	if (currentUser.isAuthenticated) {
		userButton.textContent = currentUser.username.charAt(0).toUpperCase();
		userButton.title = `Signed in as ${currentUser.username}`;
	} else {
		userButton.textContent = '👤';
		userButton.title = 'Sign In';
	}
}

// Setup auth dialog
function setupAuthDialog() {
	const authDialog = document.getElementById('authDialog');
	const userButton = document.getElementById('userButton');
	const loginTab = document.getElementById('loginTab');
	const registerTab = document.getElementById('registerTab');
	const authForm = document.getElementById('authForm');
	const submitAuthBtn = document.getElementById('submitAuthBtn');
	const cancelAuthBtn = document.getElementById('cancelAuthBtn');
	const authError = document.getElementById('authError');
	const emojiPickerBtn = document.getElementById('emojiPickerBtn');
	const emojiPickerContainer = document.getElementById('emojiPickerContainer');
	const passwordField = document.getElementById('password');

	if (!authDialog || !userButton) return;

	// Initialize emoji picker
	let picker;
	let pickerLoaded = false;

	// Show dialog on user button click
	userButton.addEventListener('click', () => {
		if (currentUser.isAuthenticated) {
			console.log('User authenticated, showing user dialog');
			console.log('Current user:', currentUser);
			showUserDialog();
		} else {
			console.log('User not authenticated, showing auth dialog');
			authDialog.showModal();
		}
	});

	// Tab switching
	if (loginTab && registerTab) {
		loginTab.addEventListener('click', () => {
			loginTab.classList.add('active-tab');
			registerTab.classList.remove('active-tab');
			submitAuthBtn.textContent = 'Login';
			authForm.dataset.mode = 'login';
		});

		registerTab.addEventListener('click', () => {
			registerTab.classList.add('active-tab');
			loginTab.classList.remove('active-tab');
			submitAuthBtn.textContent = 'Register';
			authForm.dataset.mode = 'register';
		});
	}

	// Cancel button
	if (cancelAuthBtn) {
		cancelAuthBtn.addEventListener('click', () => {
			authDialog.close();
			authForm.reset();
			hideAuthError();
			if (emojiPickerContainer) {
				emojiPickerContainer.classList.add('hidden');
			}
		});
	}

	// Form submission
	if (authForm) {
		authForm.dataset.mode = 'login'; // Default mode

		authForm.addEventListener('submit', async (e) => {
			e.preventDefault();
			hideAuthError();

			const username = document.getElementById('username').value;
			const password = document.getElementById('password').value;

			if (!username || !password) {
				showAuthError('Username and password are required');
				return;
			}

			try {
				if (authForm.dataset.mode === 'register') {
					await API.register(username, password);
				} else {
					await API.login(username, password);
				}

				// Update user state
				currentUser = await API.getUser();
				updateUserInterface();

				// Close dialog
				authDialog.close();
				authForm.reset();

				// Refresh content to show user's data
				await fetchAndDisplayLinks();
			} catch (error) {
				showAuthError(error.message || 'Authentication failed');
			}
		});
	}

	// Emoji picker button
	if (emojiPickerBtn && emojiPickerContainer) {
		// Set up click handler to load the picker on demand
		emojiPickerBtn.addEventListener('click', () => {
			// If picker isn't loaded yet, load it now
			if (!pickerLoaded) {
				// Show loading indicator
				emojiPickerContainer.innerHTML = '<div class="p-4 text-center">Loading...</div>';
				emojiPickerContainer.classList.remove('hidden');

				// Import the emoji picker element when needed
				import('https://cdn.jsdelivr.net/npm/emoji-picker-element@1.26.1/index.js')
					.then(() => {
						// Clear loading indicator
						emojiPickerContainer.innerHTML = '';

						// Create the picker element
						picker = document.createElement('emoji-picker');
						picker.classList.add('emoji-picker');
						emojiPickerContainer.appendChild(picker);

						// Set up event listeners
						picker.addEventListener('emoji-click', (event) => {
							if (passwordField) {
								passwordField.value = event.detail.unicode;
								emojiPickerContainer.classList.add('hidden');
							}
						});

						pickerLoaded = true;
					})
					.catch((err) => {
						console.error('Error loading emoji picker:', err);
						emojiPickerContainer.innerHTML = '<div class="p-4 text-center text-red-500">Failed to load</div>';
					});
			} else {
				// Just toggle visibility if already loaded
				emojiPickerContainer.classList.toggle('hidden');
			}
		});

		// Hide picker when clicking outside
		document.addEventListener('click', (e) => {
			if (
				emojiPickerContainer &&
				!emojiPickerContainer.classList.contains('hidden') &&
				!emojiPickerBtn.contains(e.target) &&
				!emojiPickerContainer.contains(e.target)
			) {
				emojiPickerContainer.classList.add('hidden');
			}
		});

		// Hide picker when dialog closes
		authDialog.addEventListener('close', () => {
			if (emojiPickerContainer) {
				emojiPickerContainer.classList.add('hidden');
			}
		});
	}
}

function showAuthError(message) {
	const authError = document.getElementById('authError');
	if (authError) {
		authError.textContent = message;
		authError.classList.remove('hidden');
	}
}

function hideAuthError() {
	const authError = document.getElementById('authError');
	if (authError) {
		authError.classList.add('hidden');
	}
}

function handleLogout() {
	// Show feedback immediately
	console.log('handleLogout called');
	UI.showStatusMessage('Logging out...');

	// Update UI immediately before waiting for the API call
	currentUser = { username: 'anonymous', isAuthenticated: false };
	updateUserInterface();

	// Return the promise chain instead of awaiting
	return API.logout()
		.then(() => {
			UI.showStatusMessage('Logged out successfully');

			// Load data in a separate tick to avoid blocking
			setTimeout(() => {
				fetchAndDisplayLinks();
			}, 10);
		})
		.catch((error) => {
			console.error('Logout failed:', error);
			UI.showError('Logout failed');
		});
}

function fetchAndDisplayLinks() {
	UI.showStatusMessage('Loading events...');

	// Return a promise chain instead of using await
	return API.get()
		.then((entries) => {
			// Process data in a separate tick to avoid UI blocking
			setTimeout(() => {
				UI.updateList(sortEntries(entries));

				if (entries.length > 0) {
					UI.showStatusMessage(`Loaded ${entries.length} event${entries.length === 1 ? '' : 's'}`);
				} else {
					UI.showStatusMessage('No events found');
				}
			}, 0);

			return entries;
		})
		.catch((error) => {
			console.error('Error fetching links:', error);
			UI.showError('Failed to load events');
		});
}

function setupImageDialog() {
	const imageDialog = document.querySelector('.image-dialog');
	if (!imageDialog) return;

	imageDialog.addEventListener('click', (e) => {
		if (!e.target.closest('img')) closeImageDialog();
	});

	imageDialog.addEventListener('cancel', (e) => {
		e.preventDefault();
		closeImageDialog();
	});
}

// Setup user dialog
function setupUserDialog() {
	const userDialog = document.getElementById('userDialog');
	const accountUsername = document.getElementById('accountUsername');
	const logoutBtn = document.getElementById('logoutBtn');
	const deleteAccountBtn = document.getElementById('deleteAccountBtn');

	if (!userDialog || !accountUsername || !logoutBtn || !deleteAccountBtn) return;

	// Close dialog when clicking outside
	userDialog.addEventListener('click', (e) => {
		if (e.target === userDialog) userDialog.close();
	});

	userDialog.addEventListener('cancel', (e) => {
		e.preventDefault();
		userDialog.close();
	});

	// Setup logout button
	logoutBtn.addEventListener('click', () => {
		userDialog.close();
		handleLogout();
	});

	// Setup delete account button
	deleteAccountBtn.addEventListener('click', () => {
		if (confirm('Are you sure you want to delete your account? This action cannot be undone.')) {
			handleDeleteAccount();
			userDialog.close();
		}
	});
}

// Show user dialog with current username
function showUserDialog() {
	const userDialog = document.getElementById('userDialog');
	const accountUsername = document.getElementById('accountUsername');

	if (!userDialog || !accountUsername) return;

	// Update username display
	accountUsername.textContent = currentUser.username;

	// Set dark mode class if needed
	const isDarkMode = document.documentElement.classList.contains('dark');
	userDialog.classList.toggle('dark', isDarkMode);

	// Show dialog
	userDialog.showModal();
}

// Handle account deletion
async function handleDeleteAccount() {
	try {
		UI.showStatusMessage('Deleting account...');

		// Update UI immediately for better feedback
		currentUser = { username: 'anonymous', isAuthenticated: false };
		updateUserInterface();

		await API.deleteAccount();
		UI.showStatusMessage('Account deleted successfully');

		// Refresh the links list
		setTimeout(() => {
			fetchAndDisplayLinks();
		}, 10);
	} catch (error) {
		console.error('Account deletion failed:', error);
		UI.showError('Failed to delete account');
	}
}

// Initialize app
document.addEventListener('DOMContentLoaded', () => {
	// Initialize theme first - this is visual and should happen immediately
	ThemeManager.init();

	// Initialize UI event delegation
	UI.initEventDelegation();

	// Set up input validation
	const linkInput = document.getElementById('linkInput');
	if (linkInput) {
		linkInput.addEventListener('input', handleInputValidation);
		handleInputValidation(); // Set initial state
	}

	// Set up form submission
	const linkForm = document.getElementById('linkForm');
	if (linkForm) {
		linkForm.addEventListener('submit', handleSubmit);
	}

	// Set up paste button
	const pasteButton = document.getElementById('pasteButton');
	if (pasteButton) {
		pasteButton.addEventListener('click', handlePaste);
	}

	// Set up clear all button
	const clearAllBtn = document.getElementById('clearAllBtn');
	if (clearAllBtn) {
		clearAllBtn.addEventListener('click', handleClearAll);
	}

	// Set up authentication dialog
	setupAuthDialog();
	console.log('Auth dialog setup complete');

	// Set up info dialog
	setupDialog('infoDialog', 'infoButton');

	// Set up image dialog
	setupImageDialog();

	// Set up user dialog
	setupUserDialog();
	console.log('User dialog setup complete');

	// Defer data loading operations to the next tick
	// This ensures the UI is responsive before loading data
	setTimeout(() => {
		// Initialize authentication state, then load events
		initializeAuth()
			.then(() => {
				// After auth is initialized, fetch and display links without blocking
				fetchAndDisplayLinks().catch((error) => {
					console.error('Error loading events:', error);
					UI.showError('Failed to load events');
				});
			})
			.catch((error) => {
				console.error('Error initializing auth:', error);
			});
	}, 100);
});

// Export functions needed by UI.js
export { handleDelete, showImagePreview, closeImageDialog, sortEntries };
