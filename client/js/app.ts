import { normalizeEventUrl, isValidUrl, sortEntries, compareUrls } from './utils';
import type { LinkEntry } from '../../common/types';
import { API } from './api';
import { UI } from './ui';
import ThemeManager from './theme';
// Note: normalize-url is loaded via importmap in the HTML

let localEntries: LinkEntry[] = [];

// Helper function to update local state and UI
const updateLocalStateAndUI = (newEntries: LinkEntry[]) => {
	// Enforce uniqueness based on ID before sorting and assigning
	const uniqueEntriesMap = new Map<string, LinkEntry>();
	newEntries.forEach((entry) => {
		if (entry.id) {
			// Only consider entries with an ID for uniqueness
			uniqueEntriesMap.set(entry.id, entry);
		}
	});
	const uniqueEntries = Array.from(uniqueEntriesMap.values());

	localEntries = sortEntries(uniqueEntries); // Sort the unique entries
	UI.updateList(localEntries);
};

// Fetch initial data and populate local state
const initializeData = async () => {
	try {
		const entries: LinkEntry[] = await API.get();
		updateLocalStateAndUI(entries);
	} catch (error) {
		console.error('Failed to initialize data:', error);
		UI.showError('Failed to load initial events');
	}
};

async function performOptimisticListUpdate<T>(
	optimisticUpdateFn: () => any,
	apiCallFn: () => Promise<T | null>,
	processSuccessFn: (response: T | null, optimisticData: any) => void,
	successMessage: string,
	errorMessagePrefix: string,
) {
	const optimisticData = optimisticUpdateFn();

	try {
		const response = await apiCallFn();
		processSuccessFn(response, optimisticData); // Update local state with final data
		UI.showStatusMessage(successMessage);
	} catch (error: any) {
		UI.showError(`${errorMessagePrefix}: ${error?.message || 'Unknown error'}`);
		console.warn('Optimistic update failed, reverting with full refresh.');
		await initializeData(); // Fetch full list to recover state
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
	const input = document.getElementById('linkInput') as HTMLInputElement | null;
	if (!input) return UI.showError('Input field not found');
	const url = input.value.trim();
	if (!isValidUrl(url)) return UI.showError('Please enter a valid URL');
	const normalizedUrl = normalizeEventUrl(url);
	if (!normalizedUrl) return UI.showError('Could not process this URL');

	const exists = localEntries.some((entry) => compareUrls(entry.url, normalizedUrl));
	if (exists) {
		UI.showStatusMessage('Link already exists in your list.');
		input.focus();
		return;
	}

	UI.clearInput();
	const tempId = `temp-${Date.now()}`;
	const loadingEntry: LinkEntry = { id: tempId, url: normalizedUrl, details: null };

	await performOptimisticListUpdate(
		() => {
			updateLocalStateAndUI([loadingEntry, ...localEntries]);
			UI.showStatusMessage('Adding event...');
			return loadingEntry; // Return the optimistic entry
		},
		() => API.analyze(normalizedUrl), // API call
		(response, optimisticEntry) => {
			// Fix for linter error: Directly use the response as the LinkEntry
			const finalEntry = response;
			if (finalEntry && finalEntry.id) {
				const updatedEntries = localEntries.map((entry) => (entry.id === optimisticEntry.id ? finalEntry : entry));
				updateLocalStateAndUI(updatedEntries);
			} else {
				console.warn('API analyze did not return a final entry, removing optimistic entry.');
				updateLocalStateAndUI(localEntries.filter((entry) => entry.id !== optimisticEntry.id));
			}
		},
		'Event added successfully',
		'Failed to add event',
	);
}

async function handleDelete(identifier: string, isUrl: boolean = true) {
	let entryToDelete: LinkEntry | undefined;
	let idToDelete: string | undefined;

	if (isUrl) {
		const urlToDelete = decodeURIComponent(identifier);
		entryToDelete = localEntries.find((entry) => entry.url === urlToDelete);
		idToDelete = entryToDelete?.id;
	} else {
		idToDelete = identifier;
		entryToDelete = localEntries.find((entry) => entry.id === idToDelete);
	}

	if (!entryToDelete || !idToDelete) {
		console.error('Attempted to delete non-existent entry:', identifier);
		UI.showError('Cannot delete event: Not found');
		return;
	}

	// Keep a copy of the entry for potential rever
	const deletedEntryData = { ...entryToDelete };
	const originalIndex = localEntries.findIndex((e) => e.id === idToDelete);

	await performOptimisticListUpdate(
		() => {
			const optimisticEntries = localEntries.filter((entry) => entry.id !== idToDelete);
			updateLocalStateAndUI(optimisticEntries);
			UI.showStatusMessage('Deleting event...');
			return { deletedEntryData, originalIndex };
		},
		() => API.delete(idToDelete as string), // Assert idToDelete is string here
		(response, optimisticData) => {
			// Process success: No action needed on local state, already removed.
			// `response` should be null on successful 204 from API.delete
			// Optional: Add logging or verification if needed.
			if (response !== null) {
				console.warn('API.delete success response was not null:', response);
			}
		},
		'Event deleted',
		'Failed to delete event',
		// TODO: Implement precise revert for deletion failure
	);
}

async function handleClearAll() {
	if (!confirm('Are you sure you want to clear all events? This cannot be undone.')) return;

	const originalEntries = [...localEntries];

	await performOptimisticListUpdate(
		() => {
			updateLocalStateAndUI([]);
			UI.showStatusMessage('Clearing all events...');
			return originalEntries;
		},
		() => API.clearAll(),
		(response, _optimisticData) => {
			if (response !== null) {
				console.warn('API.clearAll success response was not null:', response);
			}
		},
		'All events cleared',
		'Failed to clear all events',
		// TODO: Implement precise revert for clearAll failure
	);
}

// Add handleForceClear function
async function handleForceClear() {
	const btn = document.getElementById('forceClearBtn') as HTMLButtonElement | null;
	if (!btn) return;

	if (!confirm('Wipe the database?')) return;

	try {
		UI.showStatusMessage('Force clearing all events...');
		await API.forceClear();
		UI.updateList([]);

		API._updateUserState(null);
		updateUserInterface();

		UI.showStatusMessage('Database FORCE cleared');
	} catch (error: any) {
		UI.showError(error?.message || 'Failed to force clear database');
	}
}

// Image preview handling
function showImagePreview(imageUrl: string, title?: string) {
	const dialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	const img = dialog?.querySelector('img') as HTMLImageElement | null;
	if (!dialog || !img) return;

	dialog.classList.add('loading');
	dialog.showModal();

	img.style.opacity = '0';

	img.onload = () => {
		dialog.classList.remove('loading');
		img.style.opacity = '1';
	};

	img.onerror = () => {
		dialog.classList.remove('loading');
		img.alt = 'Failed to load image';
		img.style.opacity = '1';
	};

	img.alt = title || 'Event preview';
	img.src = `/api/proxy?url=${encodeURIComponent(imageUrl)}`;
}

// Function to properly close the image dialog
function closeImageDialog() {
	const dialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	const img = dialog?.querySelector('img') as HTMLImageElement | null;
	if (!dialog) return;

	dialog.close();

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
	const dialog = document.getElementById(dialogId) as HTMLDialogElement | null;
	const trigger = document.getElementById(triggerButtonId) as HTMLButtonElement | null;
	if (!dialog || !trigger) return;

	trigger.addEventListener('click', () => {
		const isDarkMode = document.documentElement.classList.contains('dark');
		dialog.classList.toggle('dark', isDarkMode);
		dialog.showModal();
	});

	dialog.addEventListener('click', (e: MouseEvent) => {
		if (e.target === dialog) dialog.close();
	});

	dialog.addEventListener('cancel', (e: Event) => {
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
				const input = document.getElementById('linkInput') as HTMLInputElement | null;
				if (input) {
					input.value = text;
				}
				UI.showStatusMessage('Pasted from clipboard');
				handleInputValidation();
			}
		}
	} catch (error) {
		console.error('Paste failed:', error);
	}
}

// User state with localStorage suppor
const CACHED_USERNAME_KEY = 'happenings_cachedUsername';

// Helper functions for localStorage
const getCachedUsername = (): string | null => localStorage.getItem(CACHED_USERNAME_KEY);
const setCachedUsername = (username: string): void => localStorage.setItem(CACHED_USERNAME_KEY, username);
const removeCachedUsername = (): void => localStorage.removeItem(CACHED_USERNAME_KEY);

// Helper functions for managing auth state classes
const setAuthState = (state: 'authenticating' | 'authenticated' | 'unauthenticated') => {
	document.documentElement.classList.remove('authenticating', 'authenticated', 'unauthenticated');
	document.documentElement.classList.add(state);
};

// User state
type User = { username: string; isAuthenticated: boolean; id?: string };
let currentUser: User = { username: 'anonymous', isAuthenticated: false };

// Function for initial synchronous state check
function checkInitialAuthState() {
	const cachedUsername = getCachedUsername();
	if (cachedUsername) {
		console.log('Optimistic auth: Found cached username', cachedUsername);
		// Optimistically set user state
		currentUser = { username: cachedUsername, isAuthenticated: true };
		// Apply an 'authenticating' state class for CSS rules
		setAuthState('authenticating');
	} else {
		console.log('Optimistic auth: No cached username found.');
		currentUser = { username: 'anonymous', isAuthenticated: false };
		setAuthState('unauthenticated');
	}
	// Update UI immediately based on optimistic state
	updateUserInterface();
}

// Initialize authentication and verify state
async function initializeAuth(): Promise<User> {
	try {
		const userResponse = await API.getUser();
		currentUser = userResponse || { username: 'anonymous', isAuthenticated: false };

		// Update UI based on *verified* state
		updateUserInterface();

		// Update root classes based on *verified* state
		if (currentUser.isAuthenticated) {
			setAuthState('authenticated');
			console.log('Auth verified: Authenticated as', currentUser.username);
			// Store username in localStorage for future optimistic checks
			setCachedUsername(currentUser.username);
			// Fetch data *only* if verified authenticated
			await initializeData();
		} else {
			setAuthState('unauthenticated');
			console.log('Auth verified: Unauthenticated.');
			// Clear local storage if verification failed despite cache hi
			removeCachedUsername();
			// Ensure list is cleared if user is not authenticated
			updateLocalStateAndUI([]);
		}

		return currentUser;
	} catch (error) {
		console.error('InitializeAuth error:', error);
		currentUser = { username: 'anonymous', isAuthenticated: false };
		updateUserInterface();
		setAuthState('unauthenticated');
		removeCachedUsername(); // Clear cache on error too
		updateLocalStateAndUI([]);
		return currentUser;
	}
}

function updateUserInterface() {
	const userButton = document.getElementById('userButton') as HTMLButtonElement | null;
	if (!userButton) return;

	userButton.textContent = currentUser.isAuthenticated ? currentUser.username.charAt(0).toUpperCase() : '👤';
	userButton.title = currentUser.isAuthenticated ? `Signed in as ${currentUser.username}` : 'Sign In';
	userButton.classList.toggle('authenticated-user', currentUser.isAuthenticated);
}

// Modified: Clear client state including localStorage
function clearClientSessionState() {
	removeCachedUsername(); // Clear localStorage cache
	currentUser = { username: 'anonymous', isAuthenticated: false };
	updateUserInterface();
	setAuthState('unauthenticated');
	updateLocalStateAndUI([]); // Clear the list data
	console.log('Client session state cleared.');
}

// Handle auth dialog interactions
function setupAuthDialog() {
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
		authForm.reset(); // Valid on HTMLFormElemen
		authForm.dataset.mode = 'login';
		// Use standard 'if' checks before assignmen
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
		currentUser.isAuthenticated ? showUserDialog() : authDialog.showModal();
	});

	// Close dialog when clicking outside
	authDialog.addEventListener('click', (e: MouseEvent) => {
		if (e.target === authDialog) {
			authDialog.close();
			resetAuthForm();
		}
	});

	// Handle ESC key for cancel
	authDialog.addEventListener('cancel', (e: Event) => {
		e.preventDefault();
		authDialog.close();
		resetAuthForm();
	});

	// Setup mode toggle
	if (authToggleBtn && submitAuthBtn && authTitle) {
		authToggleBtn.addEventListener('click', () => {
			const isLogin = authForm.dataset.mode === 'login';
			authForm.dataset.mode = isLogin ? 'register' : 'login';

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
	if (submitAuthBtn) {
		authForm.addEventListener('submit', async (e: SubmitEvent) => {
			e.preventDefault();
			hideAuthError();

			const usernameInput = document.getElementById('username') as HTMLInputElement | null;
			const username = usernameInput?.value;
			const password = passwordField?.value;

			if (!username || !password) {
				return showAuthError('Username and password are required');
			}

			try {
				submitAuthBtn.disabled = true;
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Creating...' : 'Signing in...';

				const authMethod = authForm.dataset.mode === 'register' ? API.register : API.login;
				const response = await authMethod(username, password);

				authDialog.close();
				resetAuthForm();

				// Store username in localStorage immediately for optimistic auth on next page load
				setCachedUsername(response.username);

				// Close dialog and show welcome message
				UI.showStatusMessage(`Welcome, ${response.username}!`);

				// Re-run the auth flow to update the UI and fetch data
				await initializeAuth();
			} catch (error: any) {
				showAuthError(error?.message || 'Authentication failed');
			} finally {
				submitAuthBtn.disabled = false;
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Register' : 'Login';
			}
		});
	}

	// Emoji picker setup
	if (emojiPickerBtn && emojiPickerContainer && passwordField) {
		// Only create the picker once when needed
		let picker: any;
		let pickerVisible = false;

		// Function to update picker theme based on app theme
		const updatePickerTheme = () => {
			if (!picker) return;

			const isDark = document.documentElement.classList.contains('dark');
			picker.classList.toggle('dark', isDark);
			picker.classList.toggle('light', !isDark);
		};

		const adjustPickerWidth = () => {
			if (!picker) return;
			const dialogWidth = authDialog.offsetWidth;
			if (dialogWidth > 0) {
				emojiPickerContainer.style.width = `${dialogWidth - 48}px`;
			}
		};

		emojiPickerBtn.addEventListener('click', () => {
			if (!picker) {
				picker = document.createElement('emoji-picker');
				updatePickerTheme();

				picker.addEventListener('emoji-click', (event: any) => {
					passwordField.value = event.detail.unicode;
					emojiPickerBtn.textContent = event.detail.unicode;
					emojiPickerContainer.classList.add('hidden');
					pickerVisible = false;
				});

				emojiPickerContainer.appendChild(picker);
			}

			pickerVisible = true;
			emojiPickerContainer.classList.remove('hidden');

			adjustPickerWidth();
		});

		const themeObserver = new MutationObserver((mutations) => {
			mutations.forEach((mutation) => {
				if (mutation.attributeName === 'class') {
					updatePickerTheme();
				}
			});
		});

		themeObserver.observe(document.documentElement, { attributes: true });

		document.addEventListener('click', (e: MouseEvent) => {
			const target = e.target as Node | null;
			if (
				pickerVisible &&
				!emojiPickerContainer.classList.contains('hidden') &&
				!emojiPickerBtn.contains(target) &&
				!emojiPickerContainer.contains(target)
			) {
				emojiPickerContainer.classList.add('hidden');
				pickerVisible = false;
			}
		});
	}
}

function showAuthError(message: string) {
	const authError = document.getElementById('authError') as HTMLElement | null;
	if (authError) {
		authError.textContent = message;
		authError.classList.remove('hidden');
	}
}

function hideAuthError() {
	const authError = document.getElementById('authError') as HTMLElement | null;
	if (authError) {
		authError.classList.add('hidden');
	}
}

function handleLogout() {
	UI.showStatusMessage('Logging out...');

	clearClientSessionState();

	API.logout()
		.then(() => UI.showStatusMessage('Logged out successfully'))
		.catch((error) => {
			console.error('Logout failed:', error);
			UI.showError('Logout failed, but local session cleared');
		});
}

function fetchAndDisplayLinks(): Promise<LinkEntry[]> {
	UI.showStatusMessage('Loading events...');

	return API.get()
		.then((entriesResponse) => {
			const entries: LinkEntry[] = entriesResponse || [];
			updateLocalStateAndUI(entries);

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
	const imageDialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	if (!imageDialog) return;

	imageDialog.addEventListener('click', (e: MouseEvent) => {
		const target = e.target as Element | null;
		if (!target?.closest('img')) closeImageDialog();
	});

	imageDialog.addEventListener('cancel', (e: Event) => {
		e.preventDefault();
		closeImageDialog();
	});
}

// Setup user dialog
function setupUserDialog() {
	const userDialog = document.getElementById('userDialog') as HTMLDialogElement | null;
	const accountUsername = document.getElementById('accountUsername') as HTMLElement | null;
	const logoutBtn = document.getElementById('logoutBtn') as HTMLButtonElement | null;
	const deleteAccountBtn = document.getElementById('deleteAccountBtn') as HTMLButtonElement | null;

	if (!userDialog || !accountUsername || !logoutBtn || !deleteAccountBtn) return;

	// Close dialog when clicking outside
	userDialog.addEventListener('click', (e: MouseEvent) => {
		if (e.target === userDialog) userDialog.close();
	});

	userDialog.addEventListener('cancel', (e: Event) => {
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
	const userDialog = document.getElementById('userDialog') as HTMLDialogElement | null;
	const accountUsername = document.getElementById('accountUsername') as HTMLElement | null;

	if (!userDialog || !accountUsername) return;

	accountUsername.textContent = currentUser.username;

	const isDarkMode = document.documentElement.classList.contains('dark');
	userDialog.classList.toggle('dark', isDarkMode);

	userDialog.showModal();
}

// Handle account deletion
async function handleDeleteAccount() {
	try {
		UI.showStatusMessage('Deleting account...');
		await API.deleteAccount();
		UI.showStatusMessage('Account deleted successfully');

		clearClientSessionState();

		setTimeout(() => window.location.reload(), 300);
	} catch (error: any) {
		console.error('Account deletion failed:', error);
		UI.showError(error?.message || 'Failed to delete account');
	}
}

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

	// Run the optimistic auth check *FIRST*
	checkInitialAuthState();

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

	setupAuthDialog();

	setupDialog('infoDialog', 'titleInfoButton');

	setupImageDialog();

	setupUserDialog();

	const signInPromptBtn = document.getElementById('signInPromptBtn') as HTMLButtonElement | null;
	if (signInPromptBtn) {
		signInPromptBtn.addEventListener('click', () => {
			const authDialog = document.getElementById('authDialog') as HTMLDialogElement | null;
			if (authDialog) authDialog.showModal();
		});
	}

	const calendarButton = document.getElementById('calendarButton') as HTMLButtonElement | null;
	if (calendarButton) {
		calendarButton.addEventListener('click', showCalendarDialog);
	}

	// Run full authentication check *AFTER* initial UI setup
	initializeAuth().catch((error) => {
		console.error('Authentication check failed:', error);
		setAuthState('unauthenticated');
	});
});

export { handleDelete, showImagePreview, closeImageDialog };
