import { normalizeEventUrl, isValidUrl, sortEntries, compareUrls } from './utils';
import type { LinkEntry } from '../../common/types';
import { API } from './api';
import { UI } from './ui';
import ThemeManager from './theme';
// Note: normalize-url is loaded via importmap in the HTML

let localEntries: LinkEntry[] = [];

// Helper function to update local state and UI
const updateLocalStateAndUI = (newEntries: LinkEntry[]) => {
	const uniqueEntriesMap = new Map<string, LinkEntry>();
	newEntries.forEach((entry) => {
		if (entry.id) {
			uniqueEntriesMap.set(entry.id, entry);
		}
	});
	const uniqueEntries = Array.from(uniqueEntriesMap.values());

	localEntries = sortEntries(uniqueEntries);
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
		processSuccessFn(response, optimisticData);
		UI.showStatusMessage(successMessage);
	} catch (error: any) {
		UI.showError(`${errorMessagePrefix}: ${error?.message || 'Unknown error'}`);
		console.warn('Optimistic update failed, reverting with full refresh.');
		await initializeData();
	}
}

// Input validation handler
function handleInputValidation() {
	const input = document.getElementById('linkInput') as HTMLInputElement | null;
	const submitBtn = document.querySelector('form button[type="submit"]') as HTMLButtonElement | null;
	if (!input || !submitBtn) return;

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
			return loadingEntry;
		},
		() => API.analyze(normalizedUrl),
		(response, optimisticEntry) => {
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

	const deletedEntryData = { ...entryToDelete };
	const originalIndex = localEntries.findIndex((e) => e.id === idToDelete);

	await performOptimisticListUpdate(
		() => {
			const optimisticEntries = localEntries.filter((entry) => entry.id !== idToDelete);
			updateLocalStateAndUI(optimisticEntries);
			UI.showStatusMessage('Deleting event...');
			return { deletedEntryData, originalIndex };
		},
		() => API.delete(idToDelete as string),
		(response, optimisticData) => {
			if (response !== null) {
				console.warn('API.delete success response was not null:', response);
			}
		},
		'Event deleted',
		'Failed to delete event',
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
	);
}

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

function closeImageDialog() {
	const dialog = document.querySelector('.image-dialog') as HTMLDialogElement | null;
	const img = dialog?.querySelector('img') as HTMLImageElement | null;
	if (!dialog) return;

	dialog.close();

	if (img) {
		setTimeout(() => {
			img.src = '';
			img.style.opacity = '0';
		}, 50);
	}
}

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

const USER_STORAGE_KEY = 'happenings_user';

type User = { username: string; isAuthenticated: boolean; id?: string };
let currentUser: User = { username: 'anonymous', isAuthenticated: false };

const getUserFromStorage = (): User | null => {
	try {
		const userData = localStorage.getItem(USER_STORAGE_KEY);
		if (userData) {
			const parsed = JSON.parse(userData);
			if (parsed && parsed.isAuthenticated && parsed.username) {
				return parsed as User;
			}
		}
	} catch (e) {
		console.error('Error retrieving user from storage:', e);
	}
	return null;
};

const saveUserToStorage = (user: User | null): void => {
	try {
		if (user && user.isAuthenticated) {
			localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
		} else {
			localStorage.removeItem(USER_STORAGE_KEY);
		}
	} catch (e) {
		console.error('Error saving user to storage:', e);
	}
};

const setAuthState = (state: 'authenticated' | 'unauthenticated') => {
	document.documentElement.classList.remove('authenticated', 'unauthenticated');
	document.documentElement.classList.add(state);
};

function checkInitialAuthState() {
	const hasAuthClass = document.documentElement.classList.contains('authenticated');

	const storedUser = getUserFromStorage();
	if (storedUser) {
		console.log('Optimistic auth: Found stored user data for', storedUser.username);
		currentUser = storedUser;

		if (!hasAuthClass) {
			setAuthState('authenticated');
		}

		initializeData().catch((error) => {
			console.error('Failed to load initial data during optimistic auth:', error);
		});
	} else if (hasAuthClass) {
		setAuthState('unauthenticated');
		console.log('Optimistic auth: Resetting incorrect authenticated state.');
	} else {
		currentUser = { username: 'anonymous', isAuthenticated: false };
		setAuthState('unauthenticated');
		console.log('Optimistic auth: No user data found.');
	}

	updateUserInterface();
}

async function initializeAuth(): Promise<User> {
	try {
		const userResponse = await API.getUser();

		if (userResponse && userResponse.isAuthenticated) {
			currentUser = userResponse;
			saveUserToStorage(currentUser);
			setAuthState('authenticated');
			console.log('Auth verified: Authenticated as', currentUser.username);
			await initializeData();
		} else {
			currentUser = { username: 'anonymous', isAuthenticated: false };
			setAuthState('unauthenticated');
			console.log('Auth verified: Unauthenticated.');
			saveUserToStorage(null);
			updateLocalStateAndUI([]);
		}

		updateUserInterface();
		return currentUser;
	} catch (error) {
		console.error('InitializeAuth error:', error);

		const storedUser = getUserFromStorage();
		if (storedUser && storedUser.isAuthenticated) {
			console.log('Auth verification failed, but maintaining authenticated state for better UX');
			currentUser = storedUser;
			updateUserInterface();
			return currentUser;
		}

		currentUser = { username: 'anonymous', isAuthenticated: false };
		updateUserInterface();
		setAuthState('unauthenticated');
		saveUserToStorage(null);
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

function clearClientSessionState() {
	saveUserToStorage(null);
	currentUser = { username: 'anonymous', isAuthenticated: false };
	updateUserInterface();
	setAuthState('unauthenticated');
	updateLocalStateAndUI([]);
	console.log('Client session state cleared.');
}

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
	const usernameInput = document.getElementById('username') as HTMLInputElement | null;

	if (!authDialog || !userButton || !authForm || !usernameInput || !passwordField) {
		console.error('Auth dialog essential elements not found.');
		return;
	}

	const resetAuthForm = () => {
		authForm.reset();
		authForm.dataset.mode = 'login';
		if (authTitle) authTitle.textContent = 'Sign In';
		if (submitAuthBtn) submitAuthBtn.textContent = 'Login';
		if (authToggleBtn) authToggleBtn.textContent = 'New user? Create account';
		if (emojiPickerBtn) emojiPickerBtn.textContent = '😀';
		if (emojiPickerContainer) emojiPickerContainer.classList.add('hidden');
		hideAuthError();
		passwordField.value = '';
	};

	authForm.dataset.mode = 'login';

	userButton.addEventListener('click', () => {
		currentUser.isAuthenticated ? showUserDialog() : authDialog.showModal();
	});

	authDialog.addEventListener('click', (e: MouseEvent) => {
		if (e.target === authDialog) {
			authDialog.close();
			resetAuthForm();
		}
	});

	authDialog.addEventListener('cancel', (e: Event) => {
		e.preventDefault();
		authDialog.close();
		resetAuthForm();
	});

	// Clear validation errors when username changes
	usernameInput.addEventListener('input', () => {
		// Clear errors on any username input
		hideAuthError();
	});

	// Clear validation errors when emoji password changes via the picker
	const clearPasswordValidation = () => {
		// We clear the error when password changes, as that's the action the user has just taken
		// This is smooth for the user experience - they fix one field, the error goes away
		hideAuthError();
	};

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

	if (submitAuthBtn) {
		authForm.addEventListener('submit', async (e: SubmitEvent) => {
			e.preventDefault();
			hideAuthError(); // Clear previous validation messages

			const username = usernameInput?.value;
			const password = passwordField?.value;

			// Field validation
			if (!username || !password) {
				if (!username) {
					usernameInput.setCustomValidity('Username is required');
					authForm.reportValidity();
					return;
				}

				if (!password) {
					// We attach the message to username field since password field is hidden
					usernameInput.setCustomValidity('Please select an emoji as your password');
					authForm.reportValidity();
					return;
				}
			}

			try {
				submitAuthBtn.disabled = true;
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Creating...' : 'Signing in...';

				const authMethod = authForm.dataset.mode === 'register' ? API.register : API.login;
				const response = await authMethod(username, password);

				authDialog.close();
				resetAuthForm();

				saveUserToStorage(response);

				UI.showStatusMessage(`Welcome, ${response.username}!`);

				await initializeAuth();
			} catch (error: any) {
				let errorMessage = 'Authentication failed. Please try again.';
				const rawMessage = error?.message?.toLowerCase() || '';

				if (error?.response?.status === 401) {
					errorMessage = 'Invalid username or password. Please check your credentials.';
				} else if (authForm.dataset.mode === 'login') {
					if (rawMessage.includes('user not found') || rawMessage.includes('no user')) {
						errorMessage = 'Account does not exist. Please check the username or register.';
					} else if (rawMessage.includes('invalid credentials') || rawMessage.includes('incorrect password')) {
						errorMessage = 'Incorrect password. Please try again.';
					}
				} else {
					// Register mode
					if (rawMessage.includes('username already exists') || rawMessage.includes('user exists')) {
						errorMessage = 'Username is already taken. Please choose another.';
					}
				}
				showAuthError(errorMessage); // Use the updated showAuthError
			} finally {
				submitAuthBtn.disabled = false;
				submitAuthBtn.textContent = authForm.dataset.mode === 'register' ? 'Register' : 'Login';
			}
		});
	}

	if (emojiPickerBtn && emojiPickerContainer && passwordField) {
		let picker: any;
		let pickerVisible = false;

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

					// Clear validation errors when an emoji is selected
					hideAuthError();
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
	const usernameInput = document.getElementById('username') as HTMLInputElement | null;
	const authForm = document.getElementById('authForm') as HTMLFormElement | null;
	if (usernameInput && authForm) {
		usernameInput.setCustomValidity(message);
		authForm.reportValidity();
	}
}

function hideAuthError() {
	const usernameInput = document.getElementById('username') as HTMLInputElement | null;
	if (usernameInput) {
		usernameInput.setCustomValidity('');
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

function setupUserDialog() {
	const userDialog = document.getElementById('userDialog') as HTMLDialogElement | null;
	const accountUsername = document.getElementById('accountUsername') as HTMLElement | null;
	const logoutBtn = document.getElementById('logoutBtn') as HTMLButtonElement | null;
	const deleteAccountBtn = document.getElementById('deleteAccountBtn') as HTMLButtonElement | null;

	if (!userDialog || !accountUsername || !logoutBtn || !deleteAccountBtn) return;

	userDialog.addEventListener('click', (e: MouseEvent) => {
		if (e.target === userDialog) userDialog.close();
	});

	userDialog.addEventListener('cancel', (e: Event) => {
		e.preventDefault();
		userDialog.close();
	});

	logoutBtn.addEventListener('click', () => {
		userDialog.close();
		handleLogout();
	});

	deleteAccountBtn.addEventListener('click', () => {
		if (confirm('Are you sure you want to delete your account? This action cannot be undone.')) {
			handleDeleteAccount();
			userDialog.close();
		}
	});
}

function showUserDialog() {
	const userDialog = document.getElementById('userDialog') as HTMLDialogElement | null;
	const accountUsername = document.getElementById('accountUsername') as HTMLElement | null;

	if (!userDialog || !accountUsername) return;

	accountUsername.textContent = currentUser.username;

	const isDarkMode = document.documentElement.classList.contains('dark');
	userDialog.classList.toggle('dark', isDarkMode);

	userDialog.showModal();
}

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

	urlInput.value = '';
	urlInput.placeholder = 'Loading URL...';
	copyBtn.disabled = true;
	regenBtn.disabled = true;

	const isDarkMode = document.documentElement.classList.contains('dark');
	dialog.classList.toggle('dark', isDarkMode);
	dialog.showModal();

	const updateUrlDisplay = (url: string) => {
		urlInput.value = url;
		urlInput.placeholder = 'Failed to load URL';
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
	ThemeManager.init();
	UI.initEventDelegation();
	checkInitialAuthState();

	const linkInput = document.getElementById('linkInput') as HTMLInputElement | null;
	if (linkInput) {
		linkInput.addEventListener('input', handleInputValidation);
		handleInputValidation();
	}

	const linkForm = document.getElementById('linkForm') as HTMLFormElement | null;
	if (linkForm) {
		linkForm.addEventListener('submit', handleSubmit);
	}

	const pasteButton = document.getElementById('pasteButton') as HTMLButtonElement | null;
	if (pasteButton) {
		pasteButton.addEventListener('click', handlePaste);
	}

	const clearAllBtn = document.getElementById('clearAllBtn') as HTMLButtonElement | null;
	if (clearAllBtn) {
		clearAllBtn.addEventListener('click', handleClearAll);
	}
	const forceClearBtn = document.getElementById('forceClearBtn') as HTMLButtonElement | null;
	if (forceClearBtn) {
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

	initializeAuth().catch((error) => {
		console.error('Authentication check failed:', error);
		setAuthState('unauthenticated');
	});
});

export { handleDelete, showImagePreview, closeImageDialog };
