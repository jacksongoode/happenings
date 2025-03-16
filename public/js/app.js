import { normalizeEventUrl, isValidUrl, compareUrls, getDomain, getFavicon } from './utils.js';
import { API } from './api.js';
import { UI } from './ui.js';
import { ThemeManager } from './theme.js';
// Note: normalize-url is loaded via importmap in the HTML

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
		return currentUser;
	} catch (error) {
		console.error('Error getting user info:', error);
		currentUser = { username: 'anonymous', isAuthenticated: false };
		updateUserInterface();
		return currentUser;
	}
}

function updateUserInterface() {
	const userButton = document.getElementById('userButton');
	if (!userButton) return;

	// Update button based on auth state
	userButton.textContent = currentUser.isAuthenticated ? currentUser.username.charAt(0).toUpperCase() : '👤';
	userButton.title = currentUser.isAuthenticated ? `Signed in as ${currentUser.username}` : 'Sign In';
	userButton.classList.toggle('authenticated-user', currentUser.isAuthenticated);

	// Set authentication state class on root element
	document.documentElement.classList.remove('authenticated', 'unauthenticated');
	document.documentElement.classList.add(currentUser.isAuthenticated ? 'authenticated' : 'unauthenticated');
}

// Handle auth dialog interactions
function setupAuthDialog() {
	const authDialog = document.getElementById('authDialog');
	const userButton = document.getElementById('userButton');
	const authForm = document.getElementById('authForm');
	const authTitle = document.getElementById('authTitle');
	const authToggleBtn = document.getElementById('authToggleBtn');
	const submitAuthBtn = document.getElementById('submitAuthBtn');
	const cancelAuthBtn = document.getElementById('cancelAuthBtn');
	const emojiPickerBtn = document.getElementById('emojiPickerBtn');
	const emojiPickerContainer = document.getElementById('emojiPickerContainer');
	const passwordField = document.getElementById('password');
	const authError = document.getElementById('authError');

	if (!authDialog || !userButton) return;

	// Initialize form mode
	authForm.dataset.mode = 'login';

	// Show dialog on user button click
	userButton.addEventListener('click', () => {
		currentUser.isAuthenticated ? showUserDialog() : authDialog.showModal();
	});

	// Close dialog when clicking outside
	authDialog.addEventListener('click', (e) => {
		if (e.target === authDialog) {
			authDialog.close();
			resetAuthForm();
		}
	});

	// Handle ESC key for cancel
	authDialog.addEventListener('cancel', (e) => {
		e.preventDefault();
		authDialog.close();
		resetAuthForm();
	});

	// Setup mode toggle
	if (authToggleBtn && submitAuthBtn && authTitle) {
		// Toggle between login and register modes
		authToggleBtn.addEventListener('click', () => {
			const isLogin = authForm.dataset.mode === 'login';
			authForm.dataset.mode = isLogin ? 'register' : 'login';

			// Update UI elements
			if (isLogin) {
				authTitle.textContent = 'Create Account';
				submitAuthBtn.textContent = 'Register';
				authToggleBtn.textContent = 'Already have an account? Sign in';
			} else {
				authTitle.textContent = 'Sign In';
				submitAuthBtn.textContent = 'Login';
				authToggleBtn.textContent = 'New user? Create account';
			}

			hideAuthError();
		});
	}

	// Reset auth form to initial state
	function resetAuthForm() {
		authForm.reset();
		authTitle.textContent = 'Sign In';
		submitAuthBtn.textContent = 'Login';
		authToggleBtn.textContent = 'New user? Create account';
		authForm.dataset.mode = 'login';
		emojiPickerBtn.textContent = '😀';
		emojiPickerContainer.classList.add('hidden');
		hideAuthError();
	}

	// Handle form submission
	if (authForm && submitAuthBtn) {
		authForm.addEventListener('submit', async (e) => {
			e.preventDefault();
			hideAuthError();

			const username = document.getElementById('username')?.value;
			const password = passwordField?.value;

			if (!username || !password) {
				return showAuthError('Username and password are required');
			}

			try {
				submitAuthBtn.disabled = true;
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Creating...' : 'Signing in...';

				// Call the appropriate auth method
				const authMethod = authForm.dataset.mode === 'register' ? API.register : API.login;
				const response = await authMethod(username, password);

				// Update UI and state
				authDialog.close();
				resetAuthForm();

				// Update user state
				currentUser = {
					username: response.username,
					isAuthenticated: true,
				};

				updateUserInterface();
				UI.showStatusMessage(`Welcome, ${currentUser.username}!`);
				fetchAndDisplayLinks();
			} catch (error) {
				showAuthError(error.message || 'Authentication failed');
			} finally {
				submitAuthBtn.disabled = false;
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Register' : 'Login';
			}
		});
	}

	// Emoji picker setup
	if (emojiPickerBtn && emojiPickerContainer) {
		// Only create the picker once when needed
		let picker;
		let pickerVisible = false;

		// Function to update picker theme based on app theme
		const updatePickerTheme = () => {
			if (!picker) return;

			const isDark = document.documentElement.classList.contains('dark');
			picker.classList.toggle('dark', isDark);
			picker.classList.toggle('light', !isDark);
		};

		// Function to adjust picker width to match dialog
		const adjustPickerWidth = () => {
			if (!picker) return;

			// Get the auth dialog width and adjust picker accordingly
			const authDialog = document.getElementById('authDialog');
			if (authDialog) {
				const dialogWidth = authDialog.offsetWidth;
				// Set container width to match dialog content area (accounting for padding)
				if (dialogWidth > 0) {
					emojiPickerContainer.style.width = `${dialogWidth - 48}px`; // 48px for padding (24px on each side)
				}
			}
		};

		emojiPickerBtn.addEventListener('click', () => {
			// Create picker if it doesn't exist yet
			if (!picker) {
				picker = document.createElement('emoji-picker');
				// Set initial theme based on current app theme
				updatePickerTheme();

				// Set up the event listener once
				picker.addEventListener('emoji-click', (event) => {
					passwordField.value = event.detail.unicode;
					emojiPickerBtn.textContent = event.detail.unicode;
					emojiPickerContainer.classList.add('hidden');
					pickerVisible = false;
				});

				// Add to container
				emojiPickerContainer.appendChild(picker);
			}

			// Toggle visibility
			pickerVisible = true;
			emojiPickerContainer.classList.remove('hidden');

			// Adjust width each time the picker is shown
			adjustPickerWidth();
		});

		// Listen for theme changes from ThemeManager
		document.addEventListener('themechange', updatePickerTheme);

		// Add theme change observer as fallback
		const themeObserver = new MutationObserver((mutations) => {
			mutations.forEach((mutation) => {
				if (mutation.attributeName === 'class') {
					updatePickerTheme();
				}
			});
		});

		// Start observing theme changes on the html element
		themeObserver.observe(document.documentElement, { attributes: true });

		// Hide picker when clicking outside
		document.addEventListener('click', (e) => {
			if (
				pickerVisible &&
				!emojiPickerContainer.classList.contains('hidden') &&
				!emojiPickerBtn.contains(e.target) &&
				!emojiPickerContainer.contains(e.target)
			) {
				emojiPickerContainer.classList.add('hidden');
				pickerVisible = false;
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
	UI.showStatusMessage('Logging out...');

	// Update UI immediately
	currentUser = { username: 'anonymous', isAuthenticated: false };
	updateUserInterface();

	// Send logout request to server
	API.logout()
		.then(() => UI.showStatusMessage('Logged out successfully'))
		.catch((error) => {
			console.error('Logout failed:', error);
			UI.showError('Logout failed, but local session cleared');
		});
}

function fetchAndDisplayLinks() {
	UI.showStatusMessage('Loading events...');

	return API.get()
		.then((entries) => {
			UI.updateList(sortEntries(entries));

			const message = entries.length > 0 ? `Loaded ${entries.length} event${entries.length === 1 ? '' : 's'}` : 'No events found';
			UI.showStatusMessage(message);

			return entries;
		})
		.catch((error) => {
			console.error('Error loading events:', error);
			UI.showError('Failed to load events');
			return [];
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
		await API.deleteAccount();
		UI.showStatusMessage('Account deleted successfully');

		// Update UI state
		currentUser = { username: 'anonymous', isAuthenticated: false };
		updateUserInterface();

		// Reload page after a brief delay
		setTimeout(() => window.location.reload(), 300);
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

	// Set up info dialog
	setupDialog('infoDialog', 'infoButton');

	// Set up image dialog
	setupImageDialog();

	// Set up user dialog
	setupUserDialog();

	// Set up sign in prompt button
	const signInPromptBtn = document.getElementById('signInPromptBtn');
	if (signInPromptBtn) {
		signInPromptBtn.addEventListener('click', () => {
			const authDialog = document.getElementById('authDialog');
			if (authDialog) authDialog.showModal();
		});
	}

	// Check authentication state and load data
	initializeAuth()
		.then((user) => {
			if (user.isAuthenticated) {
				fetchAndDisplayLinks();
			}
		})
		.catch((error) => {
			console.error('Authentication check failed:', error);
			document.documentElement.classList.remove('authenticated');
			document.documentElement.classList.add('unauthenticated');
		});
});

// Export functions needed by UI.js
export { handleDelete, showImagePreview, closeImageDialog, sortEntries };
