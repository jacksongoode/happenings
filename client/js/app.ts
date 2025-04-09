import { normalizeEventUrl, isValidUrl, sortEntries } from './utils';
import type { LinkEntry } from '../../common/types';
import { API } from './api';
import { UI } from './ui';
import ThemeManager from './theme';
// Note: normalize-url is loaded via importmap in the HTML

// Helper function for optimistic updates
async function performOptimisticListUpdate<T>(
	optimisticUpdateFn: () => void, // Function to update the UI optimistically
	apiCallFn: () => Promise<T>, // Function that performs the API call
	processResponseFn: (response: T) => LinkEntry[], // Function to extract entries from API response
	successMessage: string,
	errorMessagePrefix: string,
) {
	optimisticUpdateFn(); // Apply optimistic UI change

	try {
		const response = await apiCallFn();
		const finalEntries = processResponseFn(response);
		UI.updateList(sortEntries(finalEntries)); // Update UI with authoritative state
		UI.showStatusMessage(successMessage);
	} catch (error: any) {
		UI.showError(`${errorMessagePrefix}: ${error?.message || 'Unknown error'}`);
		// Revert optimistic change by fetching the actual state
		await UI.refreshList();
	}
}

// Input validation handler - only disables the submit button, no error messages while typing
function handleInputValidation() {
	// Assert types for input and button
	const input = document.getElementById('linkInput') as HTMLInputElement | null;
	const submitBtn = document.querySelector('form button[type="submit"]') as HTMLButtonElement | null;
	if (!input || !submitBtn) return;

	// Access properties safely
	submitBtn.disabled = !isValidUrl(input.value.trim());
}

// Update the analysis flow to use parsers
async function handleSubmit(e: Event) {
	e.preventDefault();
	// Assert type for input and add null check
	const input = document.getElementById('linkInput') as HTMLInputElement | null;
	if (!input) {
		UI.showError('Input field not found');
		return;
	}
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

	UI.clearInput();
	const loadingEntry: LinkEntry = { url: normalizedUrl, details: null };

	await performOptimisticListUpdate(
		() => {
			const currentEntries = UI.getCurrentEntries();
			UI.updateList(sortEntries([loadingEntry, ...currentEntries]));
			UI.showStatusMessage('Adding event...');
		},
		() => API.analyze(normalizedUrl),
		(response) => (Array.isArray(response) ? response : response?.entries || []),
		'Event added successfully',
		'Failed to add event',
	);
}

async function handleDelete(url: string) {
	const urlToDelete = decodeURIComponent(url); // Ensure consistent comparison

	await performOptimisticListUpdate(
		() => {
			const currentEntries = UI.getCurrentEntries();
			const optimisticEntries = currentEntries.filter((entry) => entry.url !== urlToDelete);
			UI.updateList(sortEntries(optimisticEntries));
			UI.showStatusMessage('Deleting event...');
		},
		() => API.delete(url),
		(response) => (Array.isArray(response) ? response : response?.entries || []),
		'Event deleted',
		'Failed to delete event',
	);
}

// Replace the existing clearAllBtn onclick handler with this function
async function handleClearAll() {
	// Assert type for button
	const btn = document.getElementById('clearAllBtn') as HTMLButtonElement | null;
	// Add null check for btn if toggleLoading requires an element
	if (!btn) return;
	if (!confirm('Are you sure you want to clear all events? This cannot be undone.')) return;

	try {
		UI.showStatusMessage('Clearing all events...');
		const entriesResponse = await API.clearAll();
		const entries: LinkEntry[] = Array.isArray(entriesResponse) ? entriesResponse : [];
		UI.updateList(entries);
		UI.showStatusMessage('All events cleared');
	} catch (error: any) {
		UI.showError(error?.message || 'Failed to clear all events');
	}
}

// Add handleForceClear function
async function handleForceClear() {
	const btn = document.getElementById('forceClearBtn') as HTMLButtonElement | null;
	if (!btn) return;

	if (!confirm('Wipe the database?')) return;

	try {
		UI.showStatusMessage('Force clearing all events...');
		await API.forceClear(); // Assuming this returns void or some confirmation
		UI.updateList([]); // Clear list locally after force clear

		API._updateUserState(null);
		updateUserInterface();

		UI.showStatusMessage('Database FORCE cleared');
	} catch (error: any) {
		UI.showError(error?.message || 'Failed to force clear database');
	}
}

// Image preview handling
function showImagePreview(imageUrl: string, title?: string) {
	// Add types
	// Assert dialog type
	const dialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	// Assert img type
	const img = dialog?.querySelector('img') as HTMLImageElement | null;
	if (!dialog || !img) return;

	// Show dialog immediately with loading state
	dialog.classList.add('loading');
	dialog.showModal(); // Now valid on HTMLDialogElement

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
	// Assert dialog type
	const dialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	// Assert img type
	const img = dialog?.querySelector('img') as HTMLImageElement | null;
	if (!dialog) return;

	dialog.close(); // Now valid on HTMLDialogElement

	// Clear the image source after closing the dialog
	if (img) {
		// Slight delay to ensure dialog is closed firs
		setTimeout(() => {
			img.src = '';
			img.style.opacity = '0';
		}, 50);
	}
}

// Setup dialog
function setupDialog(dialogId: string, triggerButtonId: string) {
	// Add types
	// Assert dialog type
	const dialog = document.getElementById(dialogId) as HTMLDialogElement | null;
	// Assert trigger type
	const trigger = document.getElementById(triggerButtonId) as HTMLButtonElement | null;
	if (!dialog || !trigger) return;

	trigger.addEventListener('click', () => {
		const isDarkMode = document.documentElement.classList.contains('dark');
		dialog.classList.toggle('dark', isDarkMode);
		dialog.showModal(); // Now valid on HTMLDialogElement
	});

	dialog.addEventListener('click', (e: MouseEvent) => {
		// Add type
		// Check if the click target is the dialog itself (the backdrop)
		if (e.target === dialog) dialog.close(); // Now valid on HTMLDialogElement
	});

	dialog.addEventListener('cancel', (e: Event) => {
		// Add type
		e.preventDefault();
		dialog.close(); // Now valid on HTMLDialogElement
	});
}

// Paste handling
async function handlePaste() {
	try {
		if (navigator.clipboard?.readText) {
			const text = await navigator.clipboard.readText();
			if (text) {
				// Assert type and add null check
				const input = document.getElementById('linkInput') as HTMLInputElement | null;
				if (input) {
					input.value = text;
				}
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
// Define a User type
type User = { username: string; isAuthenticated: boolean; id?: string }; // Add id if needed
let currentUser: User = { username: 'anonymous', isAuthenticated: false };

// Authentication functions
async function initializeAuth(): Promise<User> {
	// Define return type
	try {
		const userResponse = await API.getUser();
		// Handle potential null response from API.getUser()
		currentUser = userResponse || { username: 'anonymous', isAuthenticated: false };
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
	// Assert type
	const userButton = document.getElementById('userButton') as HTMLButtonElement | null;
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
	// Assert types for all elements
	const authDialog = document.getElementById('authDialog') as HTMLDialogElement | null;
	const userButton = document.getElementById('userButton') as HTMLButtonElement | null;
	const authForm = document.getElementById('authForm') as HTMLFormElement | null;
	const authTitle = document.getElementById('authTitle') as HTMLElement | null;
	const authToggleBtn = document.getElementById('authToggleBtn') as HTMLButtonElement | null;
	const submitAuthBtn = document.getElementById('submitAuthBtn') as HTMLButtonElement | null;
	const emojiPickerBtn = document.getElementById('emojiPickerBtn') as HTMLButtonElement | null;
	const emojiPickerContainer = document.getElementById('emojiPickerContainer') as HTMLElement | null;
	const passwordField = document.getElementById('password') as HTMLInputElement | null;
	const authError = document.getElementById('authError') as HTMLElement | null;

	if (!authDialog || !userButton || !authForm) {
		console.error('Auth dialog essential elements not found.');
		return;
	}

	const resetAuthForm = () => {
		authForm.reset(); // Valid on HTMLFormElement
		authForm.dataset.mode = 'login';
		// Use standard 'if' checks before assignment
		if (authTitle) authTitle.textContent = 'Sign In';
		if (submitAuthBtn) submitAuthBtn.textContent = 'Login';
		if (authToggleBtn) authToggleBtn.textContent = 'New user? Create account';
		if (emojiPickerBtn) emojiPickerBtn.textContent = '😀';
		if (emojiPickerContainer) emojiPickerContainer.classList.add('hidden');
		hideAuthError(); // Assumes hideAuthError handles potential nulls internally
	};

	// Initialize form mode
	authForm.dataset.mode = 'login';

	// Show dialog on user button click
	userButton.addEventListener('click', () => {
		currentUser.isAuthenticated ? showUserDialog() : authDialog.showModal(); // Valid on HTMLDialogElement
	});

	// Close dialog when clicking outside
	authDialog.addEventListener('click', (e: MouseEvent) => {
		// Add type
		// Check if the click target is the dialog itself (the backdrop)
		if (e.target === authDialog) {
			authDialog.close(); // Valid on HTMLDialogElement
			resetAuthForm(); // Call the inner function
		}
	});

	// Handle ESC key for cancel
	authDialog.addEventListener('cancel', (e: Event) => {
		// Add type
		e.preventDefault();
		authDialog.close(); // Now valid on HTMLDialogElement
		resetAuthForm(); // Call the inner function
	});

	// Setup mode toggle
	// Check for optional elements needed for this specific feature
	if (authToggleBtn && submitAuthBtn && authTitle) {
		// Toggle between login and register modes
		authToggleBtn.addEventListener('click', () => {
			// authForm is guaranteed non-null here due to outer check
			const isLogin = authForm.dataset.mode === 'login';
			authForm.dataset.mode = isLogin ? 'register' : 'login';

			// Update UI elements (already checked for null)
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

	// Handle form submission
	// Check for optional elements needed for this specific feature
	if (submitAuthBtn) {
		authForm.addEventListener('submit', async (e: SubmitEvent) => {
			// Use SubmitEvent
			e.preventDefault();
			hideAuthError();

			// Assert type for username input
			const usernameInput = document.getElementById('username') as HTMLInputElement | null;
			const username = usernameInput?.value;
			// passwordField is already checked and asserted above
			const password = passwordField?.value;

			if (!username || !password) {
				return showAuthError('Username and password are required');
			}

			// submitAuthBtn is guaranteed non-null here
			try {
				submitAuthBtn.disabled = true; // Valid on HTMLButtonElement
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Creating...' : 'Signing in...';

				// Call the appropriate auth method
				const authMethod = authForm.dataset.mode === 'register' ? API.register : API.login;
				// Assuming API methods return { username: string }
				const response = await authMethod(username, password);

				// Update UI and state
				// authDialog is guaranteed non-null here
				authDialog.close(); // Valid on HTMLDialogElement
				resetAuthForm(); // Call the inner function

				// Update user state
				currentUser = {
					username: response.username,
					isAuthenticated: true,
				};

				updateUserInterface();
				UI.showStatusMessage(`Welcome, ${currentUser.username}!`);
				fetchAndDisplayLinks();
			} catch (error: any) {
				// Type error
				showAuthError(error?.message || 'Authentication failed');
			} finally {
				// submitAuthBtn is guaranteed non-null here
				submitAuthBtn.disabled = false; // Valid on HTMLButtonElement
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Register' : 'Login';
			}
		});
	}

	// Emoji picker setup
	// Check for optional elements needed for this specific feature
	if (emojiPickerBtn && emojiPickerContainer && passwordField) {
		// Only create the picker once when needed
		let picker: any; // Use 'any' or find/install types for emoji-picker-element
		let pickerVisible = false;

		// Function to update picker theme based on app theme
		const updatePickerTheme = () => {
			if (!picker) return;

			const isDark = document.documentElement.classList.contains('dark');
			// Assuming picker has classList
			picker.classList.toggle('dark', isDark);
			picker.classList.toggle('light', !isDark);
		};

		// Function to adjust picker width to match dialog
		const adjustPickerWidth = () => {
			if (!picker) return;

			// Get the auth dialog width and adjust picker accordingly
			// authDialog is guaranteed non-null here
			const dialogWidth = authDialog.offsetWidth;
			// Set container width to match dialog content area (accounting for padding)
			if (dialogWidth > 0) {
				// emojiPickerContainer is guaranteed non-null here
				emojiPickerContainer.style.width = `${dialogWidth - 48}px`; // 48px for padding (24px on each side)
			}
		};

		emojiPickerBtn.addEventListener('click', () => {
			// Create picker if it doesn't exist yet
			if (!picker) {
				picker = document.createElement('emoji-picker');
				// Set initial theme based on current app theme
				updatePickerTheme();

				// Set up the event listener once
				// Use 'any' for event or find specific type for emoji-picker-element event
				picker.addEventListener('emoji-click', (event: any) => {
					// passwordField and emojiPickerBtn guaranteed non-null here
					passwordField.value = event.detail.unicode; // Valid on HTMLInputElement
					emojiPickerBtn.textContent = event.detail.unicode;
					// emojiPickerContainer guaranteed non-null here
					emojiPickerContainer.classList.add('hidden');
					pickerVisible = false;
				});

				// Add to container
				// emojiPickerContainer guaranteed non-null here
				emojiPickerContainer.appendChild(picker);
			}

			// Toggle visibility
			pickerVisible = true;
			// emojiPickerContainer guaranteed non-null here
			emojiPickerContainer.classList.remove('hidden');

			// Adjust width each time the picker is shown
			adjustPickerWidth();
		});

		// Listen for theme changes from ThemeManager - Assuming ThemeManager dispatches this event
		// document.addEventListener('themechange', updatePickerTheme);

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
		document.addEventListener('click', (e: MouseEvent) => {
			// Add type
			// Check if target is a Node before calling contains
			const target = e.target as Node | null;
			if (
				pickerVisible &&
				!emojiPickerContainer.classList.contains('hidden') &&
				!emojiPickerBtn.contains(target) && // contains expects Node | null
				!emojiPickerContainer.contains(target) // contains expects Node | null
			) {
				emojiPickerContainer.classList.add('hidden');
				pickerVisible = false;
			}
		});
	}
}

function showAuthError(message: string) {
	// Add type
	// Assert type
	const authError = document.getElementById('authError') as HTMLElement | null;
	if (authError) {
		authError.textContent = message;
		authError.classList.remove('hidden');
	}
}

function hideAuthError() {
	// Assert type
	const authError = document.getElementById('authError') as HTMLElement | null;
	if (authError) {
		authError.classList.add('hidden');
	}
}

function handleLogout() {
	UI.showStatusMessage('Logging out...');

	// Update UI immediately
	clearClientSessionState();

	// Send logout request to server
	API.logout()
		.then(() => UI.showStatusMessage('Logged out successfully'))
		.catch((error) => {
			console.error('Logout failed:', error);
			UI.showError('Logout failed, but local session cleared');
		});
}

function fetchAndDisplayLinks(): Promise<LinkEntry[]> {
	// Define return type
	UI.showStatusMessage('Loading events...');

	return API.get()
		.then((entriesResponse) => {
			// Assuming API.get() returns LinkEntry[] | { entries: LinkEntry[] } | null
			const entries: LinkEntry[] = Array.isArray(entriesResponse) ? entriesResponse : entriesResponse?.entries || [];
			UI.updateList(sortEntries(entries));

			const message = entries.length > 0 ? `Loaded ${entries.length} event${entries.length === 1 ? '' : 's'}` : 'No events found';
			UI.showStatusMessage(message);

			return entries;
		})
		.catch((error) => {
			console.error('Error loading events:', error);
			UI.showError('Failed to load events');
			return []; // Return empty array on error
		});
}

function setupImageDialog() {
	// Assert type
	const imageDialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	if (!imageDialog) return;

	imageDialog.addEventListener('click', (e: MouseEvent) => {
		// Add type
		// Check if target is an Element before calling closest
		const target = e.target as Element | null;
		if (!target?.closest('img')) closeImageDialog();
	});

	imageDialog.addEventListener('cancel', (e: Event) => {
		// Add type
		e.preventDefault();
		closeImageDialog();
	});
}

// Setup user dialog
function setupUserDialog() {
	// Assert types
	const userDialog = document.getElementById('userDialog') as HTMLDialogElement | null;
	const accountUsername = document.getElementById('accountUsername') as HTMLElement | null;
	const logoutBtn = document.getElementById('logoutBtn') as HTMLButtonElement | null;
	const deleteAccountBtn = document.getElementById('deleteAccountBtn') as HTMLButtonElement | null;

	if (!userDialog || !accountUsername || !logoutBtn || !deleteAccountBtn) return;

	// Close dialog when clicking outside
	userDialog.addEventListener('click', (e: MouseEvent) => {
		// Add type
		if (e.target === userDialog) userDialog.close(); // Valid on HTMLDialogElement
	});

	userDialog.addEventListener('cancel', (e: Event) => {
		// Add type
		e.preventDefault();
		userDialog.close(); // Valid on HTMLDialogElement
	});

	// Setup logout button
	logoutBtn.addEventListener('click', () => {
		userDialog.close(); // Valid on HTMLDialogElement
		handleLogout();
	});

	// Setup delete account button
	deleteAccountBtn.addEventListener('click', () => {
		if (confirm('Are you sure you want to delete your account? This action cannot be undone.')) {
			handleDeleteAccount();
			userDialog.close(); // Valid on HTMLDialogElement
		}
	});
}

// Show user dialog with current username
function showUserDialog() {
	// Assert types
	const userDialog = document.getElementById('userDialog') as HTMLDialogElement | null;
	const accountUsername = document.getElementById('accountUsername') as HTMLElement | null;

	if (!userDialog || !accountUsername) return;

	// Update username display
	accountUsername.textContent = currentUser.username;

	// Set dark mode class if needed
	const isDarkMode = document.documentElement.classList.contains('dark');
	userDialog.classList.toggle('dark', isDarkMode);

	// Show dialog
	userDialog.showModal(); // Valid on HTMLDialogElement
}

// Handle account deletion
async function handleDeleteAccount() {
	try {
		UI.showStatusMessage('Deleting account...');
		await API.deleteAccount();
		UI.showStatusMessage('Account deleted successfully');

		// Update UI state
		clearClientSessionState();

		// Reload page after a brief delay
		setTimeout(() => window.location.reload(), 300);
	} catch (error: any) {
		// Type error
		console.error('Account deletion failed:', error);
		UI.showError(error?.message || 'Failed to delete account');
	}
}

// Helper to clear client-side user state and update UI
function clearClientSessionState() {
	API._updateUserState(null);
	// Reset the currentUser variable directly
	currentUser = { username: 'anonymous', isAuthenticated: false };
	updateUserInterface();
}

// Add function to handle showing the calendar subscription dialog
async function showCalendarDialog() {
	const dialog = document.getElementById('calendarDialog') as HTMLDialogElement | null;
	const urlInput = document.getElementById('calendarUrlInput') as HTMLInputElement | null;
	const copyBtn = document.getElementById('copyCalendarUrlBtn') as HTMLButtonElement | null;
	const regenBtn = document.getElementById('regenerateTokenBtn') as HTMLButtonElement | null;
	const closeBtn = document.getElementById('closeCalendarDialogBtn') as HTMLButtonElement | null;

	if (!dialog || !urlInput || !copyBtn || !regenBtn || !closeBtn) {
		console.error('Calendar dialog elements not found');
		UI.showError('Could not open calendar dialog.');
		return;
	}

	// Show loading state
	urlInput.value = '';
	urlInput.placeholder = 'Loading URL...';
	copyBtn.disabled = true;
	regenBtn.disabled = true;

	const isDarkMode = document.documentElement.classList.contains('dark');
	dialog.classList.toggle('dark', isDarkMode);
	dialog.showModal();

	const updateUrlDisplay = (url: string) => {
		urlInput.value = url;
		urlInput.placeholder = 'Failed to load URL'; // Fallback placeholder
		copyBtn.disabled = false;
		regenBtn.disabled = false;
		copyBtn.textContent = '📋';
	};

	try {
		const calendarUrl = await API.getCalendarUrl();
		updateUrlDisplay(calendarUrl);
	} catch (error: any) {
		console.error('Failed to get calendar URL:', error);
		UI.showError(error?.message || 'Failed to load calendar URL');
		urlInput.placeholder = 'Error loading URL';
		regenBtn.disabled = false;
	}

	// Setup button listeners
	copyBtn.onclick = () => {
		if (navigator.clipboard && urlInput.value) {
			navigator.clipboard
				.writeText(urlInput.value)
				.then(() => {
					copyBtn.textContent = '✅';
					setTimeout(() => {
						copyBtn.textContent = '📋';
					}, 1500);
				})
				.catch((err) => {
					console.error('Failed to copy URL:', err);
					UI.showError('Failed to copy URL');
				});
		} else {
			UI.showError('Clipboard not available or no URL to copy.');
		}
	};

	regenBtn.onclick = async () => {
		if (!confirm('Regenerating the URL will invalidate the old one. Continue?')) return;

		copyBtn.disabled = true;
		regenBtn.disabled = true;
		urlInput.value = '';
		urlInput.placeholder = 'Regenerating URL...';

		try {
			const newUrl = await API.regenerateCalendarToken();
			updateUrlDisplay(newUrl);
			UI.showStatusMessage('Calendar URL regenerated');
		} catch (error: any) {
			console.error('Failed to regenerate token:', error);
			UI.showError(error?.message || 'Failed to regenerate URL');
			urlInput.placeholder = 'Error regenerating URL';
			regenBtn.disabled = false;
		}
	};

	closeBtn.onclick = () => dialog.close();
	dialog.onclick = (e) => {
		if (e.target === dialog) dialog.close();
	};
	dialog.oncancel = (e) => {
		e.preventDefault();
		dialog.close();
	};
}

// Initialize app
document.addEventListener('DOMContentLoaded', () => {
	// Initialize theme first - this is visual and should happen immediately
	ThemeManager.init();

	// Initialize UI event delegation
	UI.initEventDelegation();

	// Set up input validation
	// Assert type
	const linkInput = document.getElementById('linkInput') as HTMLInputElement | null;
	if (linkInput) {
		linkInput.addEventListener('input', handleInputValidation);
		handleInputValidation(); // Set initial state
	}

	// Set up form submission
	// Assert type
	const linkForm = document.getElementById('linkForm') as HTMLFormElement | null;
	if (linkForm) {
		linkForm.addEventListener('submit', handleSubmit);
	}

	// Set up paste button
	// Assert type
	const pasteButton = document.getElementById('pasteButton') as HTMLButtonElement | null;
	if (pasteButton) {
		pasteButton.addEventListener('click', handlePaste);
	}

	// Set up clear all button
	// Assert type
	const clearAllBtn = document.getElementById('clearAllBtn') as HTMLButtonElement | null;
	if (clearAllBtn) {
		// Pass the function reference directly
		clearAllBtn.addEventListener('click', handleClearAll);
	}
	// Set up force clear button
	// Assert type
	const forceClearBtn = document.getElementById('forceClearBtn') as HTMLButtonElement | null;
	if (forceClearBtn) {
		// Pass the function reference directly
		forceClearBtn.addEventListener('click', handleForceClear);
	}

	// Set up authentication dialog
	setupAuthDialog();

	// Set up info dialog
	setupDialog('infoDialog', 'titleInfoButton');

	// Set up image dialog
	setupImageDialog();

	// Set up user dialog
	setupUserDialog();

	// Set up sign in prompt button
	// Assert type
	const signInPromptBtn = document.getElementById('signInPromptBtn') as HTMLButtonElement | null;
	if (signInPromptBtn) {
		signInPromptBtn.addEventListener('click', () => {
			// Assert type
			const authDialog = document.getElementById('authDialog') as HTMLDialogElement | null;
			if (authDialog) authDialog.showModal(); // Valid on HTMLDialogElement
		});
	}

	// Set up calendar button
	const calendarButton = document.getElementById('calendarButton') as HTMLButtonElement | null;
	if (calendarButton) {
		calendarButton.addEventListener('click', showCalendarDialog);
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
export { handleDelete, showImagePreview, closeImageDialog };
