import { normalizeEventUrl, isValidUrl, sortEntries, compareUrls, handleDirectPasteImage } from './utils';
import type { LinkEntry, EntryDetails } from '../../common/types'; // Import EntryDetails
import { API } from './api';
import { UI } from './ui';
import ThemeManager from './theme';
// Import Photon WASM parts - use the 'others' entry point for browser compatibility
import { initPhoton, PhotonImage, resize, SamplingFilter } from '@cf-wasm/photon/others';

// Domains that require the image proxy due to CORS or other issues
const PROXY_REQUIRED_DOMAINS: string[] = ['instagram.com', '.cdninstagram.com'];

let localEntries: LinkEntry[] = [];
let photonInitialized = false; // Flag to track Photon initialization

// Initialize Photon WASM - must be done before using Photon functions
async function initializePhoton() {
	if (photonInitialized) return;
	try {
		// Provide the path to the WASM file relative to the built JS bundle
		// Load the correctly named wasm file (copied by the build script)
		await initPhoton({
			module_or_path: new URL('/photon_rs_bg.wasm', window.location.origin), // Match the copied filename
		});
		photonInitialized = true;
		console.log('Photon WASM initialized successfully.');
	} catch (error) {
		console.error('Failed to initialize Photon WASM:', error);
		UI.showError('Image processing library failed to load. Uploads may not work.');
	}
}

// Export this function so it can be called from ui.ts
export const updateLocalStateAndUI = (newEntries: LinkEntry[]) => {
	const uniqueEntriesMap = new Map<string, LinkEntry>();
	newEntries.forEach((entry) => {
		if (entry.id) {
			uniqueEntriesMap.set(entry.id, entry);
		}
	});
	const uniqueEntries = Array.from(uniqueEntriesMap.values());

	localEntries = sortEntries(uniqueEntries);
	UI.updateList(localEntries);

	// Save entries to localStorage if user is authenticated
	if (currentUser && currentUser.isAuthenticated) {
		saveUserEntriesToStorage(localEntries);
	}
};

// Export this function so it can be called from ui.ts
export const initializeData = async () => {
	try {
		const entries: LinkEntry[] = await API.get();
		updateLocalStateAndUI(entries); // UI.updateList will handle .list-visible
	} catch (error) {
		console.error('Failed to initialize data:', error);
		UI.showError('Failed to load initial events');
		// If an error occurs, UI.updateList([]) might be called by an outer handler,
		// or we can ensure the list is reset here if it was previously visible.
		const linkListElement = document.getElementById('linkList');
		if (linkListElement) {
			linkListElement.classList.remove('list-visible');
		}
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

		// Only show success message if the API call didn't throw
		if (response !== undefined) {
			UI.showStatusMessage(successMessage);
		}
	} catch (error: any) {
		UI.showError(`${errorMessagePrefix}: ${error?.message || 'Unknown error'}`);
		console.warn('Optimistic update failed, removing temporary entry and reverting with full refresh.');

		if (optimisticData && typeof optimisticData === 'object' && 'id' in optimisticData) {
			const tempEntryId = optimisticData.id;
			const cleanedEntries = localEntries.filter((entry) => entry.id !== tempEntryId);
			updateLocalStateAndUI(cleanedEntries);
		} else {
			console.warn('Could not identify temporary entry ID for immediate removal.');
		}

		await initializeData();
	}
}

function handleInputValidation() {
	const input = document.getElementById('linkInput') as HTMLInputElement | null;
	const submitBtn = document.querySelector('form button[type="submit"]') as HTMLButtonElement | null;
	if (!input || !submitBtn) return;

	submitBtn.disabled = !isValidUrl(input.value.trim());
}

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
	handleInputValidation(); // Re-validate after clearing

	const tempId = `temp-${Date.now()}`;
	const loadingEntry: LinkEntry = { id: tempId, url: normalizedUrl, details: null };
	const ANALYSIS_TIMEOUT_MS = 15000; // Increased timeout slightly

	await performOptimisticListUpdate(
		() => {
			updateLocalStateAndUI([loadingEntry, ...localEntries]);
			UI.showStatusMessage('Analyzing event...');
			return loadingEntry;
		},
		async () => {
			const timeoutPromise = new Promise<never>((_, reject) =>
				setTimeout(() => reject(new Error(`Analysis timed out`)), ANALYSIS_TIMEOUT_MS),
			);

			try {
				// Use the renamed API.addLink method
				return await Promise.race([API.addLink(normalizedUrl), timeoutPromise]);
			} catch (error) {
				throw error;
			}
		},
		(response, optimisticEntry) => {
			const finalEntry = response;
			// Only update the UI if the API call was successful and returned a valid entry
			if (finalEntry && finalEntry.id) {
				updateLocalStateAndUI(localEntries.map((entry) => (entry.id === optimisticEntry.id ? finalEntry : entry)));
			}
		},
		'Event added successfully from link',
		'Failed to add event from link',
	);
}

// New function to handle photo upload and submission
async function handlePhotoUpload(file: File) {
	// if (!photonInitialized) {
	// 	UI.showError('Image processing library not ready. Please wait or refresh.');
	// 	return;
	// }
	if (!file) return UI.showError('No photo selected');

	UI.clearInput(); // Clear link input if a photo is uploaded
	handleInputValidation(); // Update button states

	const tempId = `temp-photo-${Date.now()}`;
	// Create a temporary URL for the preview image
	const tempImageUrl = URL.createObjectURL(file);
	const loadingEntry: LinkEntry = {
		id: tempId,
		url: `photo://${file.name}`, // Use a pseudo-protocol for photos
		details: null, // Set details to null for consistent loading state
		tempPreviewUrl: tempImageUrl, // Use this for the temporary local preview
	};
	const ANALYSIS_TIMEOUT_MS = 20000; // Longer timeout for photo analysis + upload

	await performOptimisticListUpdate(
		() => {
			updateLocalStateAndUI([loadingEntry, ...localEntries]);
			UI.showStatusMessage('Compressing photo...');
			return loadingEntry;
		},
		async () => {
			const timeoutPromise = new Promise<never>((_, reject) =>
				setTimeout(() => reject(new Error(`Photo analysis timed out`)), ANALYSIS_TIMEOUT_MS),
			);

			try {
				const MAX_FILE_SIZE_MB = 10; // Increase limit slightly for raw uploads, adjust as needed

				// 1. Check original file size
				if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
					throw new Error(`Original photo too large (${(file.size / 1024 / 1024).toFixed(2)}MB). Max ${MAX_FILE_SIZE_MB}MB allowed.`);
				}

				// 2. Upload the original file blob directly
				UI.showStatusMessage('Uploading photo...');
				// Pass the original 'file' object (which is a Blob)
				const uploadResult = await API.uploadPhoto(file, file.name);
				const r2Key = uploadResult.key;

				// 3. Trigger analysis using the R2 key
				UI.showStatusMessage('Analyzing photo...');
				return await Promise.race([API.analyzePhotoByKey(r2Key, file.name), timeoutPromise]);
			} catch (error) {
				// Clean up blob URL if processing or upload fails
				URL.revokeObjectURL(tempImageUrl);
				throw error; // Re-throw to be caught by performOptimisticListUpdate
			}
		},
		(response, optimisticEntry) => {
			const finalEntry = response;
			// Clean up the temporary blob URL after success or failure handled
			if (optimisticEntry.tempPreviewUrl) {
				URL.revokeObjectURL(optimisticEntry.tempPreviewUrl);
			}

			if (finalEntry && finalEntry.id) {
				// Replace the temporary entry with the final one from the API
				updateLocalStateAndUI(localEntries.map((entry) => (entry.id === optimisticEntry.id ? finalEntry : entry)));
			} else {
				// If API failed but didn't throw (e.g., analysis failure), remove temp entry
				updateLocalStateAndUI(localEntries.filter((entry) => entry.id !== optimisticEntry.id));
			}
		},
		'Photo added successfully',
		'Failed to add photo',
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
		(_response, _optimisticData) => {
			// Already handled by optimistic update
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
		(_response, _optimisticData) => {
			// Already handled by optimistic update
		},
		'All events cleared',
		'Failed to clear all events',
	);
}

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

	// Helper function to determine the final image source URL
	const determineImageSource = (url: string | null | undefined): string => {
		if (!url) {
			img.alt = 'Image not available';
			return '';
		}

		// Direct load for internal/blob URLs
		if (url.startsWith('/images/') || url.startsWith('blob:')) {
			return url;
		}

		if (url.startsWith('http')) {
			try {
				const hostname = new URL(url).hostname;
				const requiresProxy = PROXY_REQUIRED_DOMAINS.some((domain) =>
					domain.startsWith('.') ? hostname.endsWith(domain) : hostname === domain,
				);

				if (requiresProxy) {
					return `/api/proxy?url=${encodeURIComponent(url)}`;
				}
				// Fall through for direct load if proxy not required
			} catch (e) {
				// Fall through to direct load on URL parse error
				console.warn(`[showImagePreview] Failed to parse URL, falling back to direct load: ${url}`, e);
			}
			// Direct load for non-proxied external URLs or on parse error
			return url;
		}

		// Fallback for other cases (e.g., relative paths) - load directly
		console.warn(`[showImagePreview] Using direct source for potentially relative/unknown URL format: ${url}`);
		return url;
	};

	img.src = determineImageSource(imageUrl);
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

// const USER_STORAGE_KEY = 'happenings_user'; // This is defined below, removing duplicate
const USER_STORAGE_KEY = 'happenings_user';
const USER_ENTRIES_STORAGE_KEY = 'happenings_user_entries';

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

const getUserEntriesFromStorage = (): LinkEntry[] => {
	const entriesData = localStorage.getItem(USER_ENTRIES_STORAGE_KEY);
	if (!entriesData) {
		return [];
	}

	try {
		const parsed = JSON.parse(entriesData);
		if (Array.isArray(parsed)) {
			return parsed as LinkEntry[];
		}
		console.warn('User entries from storage was not an array. Clearing malformed data:', parsed);
	} catch (e) {
		console.error('Error parsing user entries from storage. Clearing potentially corrupted data:', e);
	}

	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	return [];
};

const saveUserEntriesToStorage = (entries: LinkEntry[]): void => {
	try {
		localStorage.setItem(USER_ENTRIES_STORAGE_KEY, JSON.stringify(entries));
	} catch (e) {
		console.error('Error saving user entries to storage:', e);
	}
};

const setAuthState = (state: 'authenticated' | 'unauthenticated') => {
	document.documentElement.classList.remove('authenticated', 'unauthenticated');
	document.documentElement.classList.add(state);
};

async function initializeAppAuth(): Promise<void> {
	let initialLoadUser: User | null = null;
	let optimisticallyLoadedEntries = false;

	try {
		initialLoadUser = getUserFromStorage();
		if (initialLoadUser) {
			console.log('Optimistic auth: Found stored user data for', initialLoadUser.username);
			currentUser = initialLoadUser;
			setAuthState('authenticated');
			updateUserInterface();

			const cachedEntries = getUserEntriesFromStorage();
			if (cachedEntries.length > 0) {
				console.log('Optimistic data: Found cached entries for user.');
				updateLocalStateAndUI(cachedEntries);
				optimisticallyLoadedEntries = true;
			}
			initializeData().catch(console.error);
		} else {
			console.log('Optimistic auth: No user data found.');
			currentUser = { username: 'anonymous', isAuthenticated: false };
			setAuthState('unauthenticated');
			updateUserInterface();
			updateLocalStateAndUI([]);
			localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
		}
	} catch (e) {
		console.error('Error during optimistic auth setup:', e);
		currentUser = { username: 'anonymous', isAuthenticated: false };
		setAuthState('unauthenticated');
		updateUserInterface();
		updateLocalStateAndUI([]);
		localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	}

	try {
		const serverUser = await API.getUser();

		if (serverUser && serverUser.isAuthenticated) {
			if (!currentUser.isAuthenticated || currentUser.username !== serverUser.username) {
				console.log('Auth state corrected by server: Authenticated as', serverUser.username);
				currentUser = serverUser;
				saveUserToStorage(currentUser);
				setAuthState('authenticated');
				updateUserInterface();
				initializeData().catch(console.error);
			} else {
				console.log('Auth verified: Server confirmed state for', currentUser.username);
				// If we had an initial user but didn't find cached entries, try loading data now.
				if (initialLoadUser && !optimisticallyLoadedEntries) {
					initializeData().catch(console.error);
				}
			}
		} else {
			if (currentUser.isAuthenticated) {
				console.log('Auth state corrected by server: Unauthenticated.');
				clearClientSessionState();
			} else {
				console.log('Auth verified: Server confirmed unauthenticated state.');
				localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
				updateLocalStateAndUI([]);
			}
		}
	} catch (error) {
		console.error('API auth verification failed:', error);
		if (initialLoadUser) {
			console.warn('Maintaining optimistic authenticated state despite API error for user verification.');
		} else {
			// No initial user, and API failed. Ensure clean unauthenticated state.
			clearClientSessionState();
		}
	}
}

function updateUserInterface() {
	const userButton = document.getElementById('userButton') as HTMLButtonElement | null;
	if (!userButton) return;

	userButton.innerHTML = currentUser.isAuthenticated
		? currentUser.username.charAt(0).toUpperCase()
		: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-log-in-icon lucide-log-in"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/></svg>';
	userButton.title = currentUser.isAuthenticated ? `Signed in as ${currentUser.username}` : 'Sign In';
	userButton.classList.toggle('authenticated-user', currentUser.isAuthenticated);
}

function clearClientSessionState() {
	saveUserToStorage(null);
	currentUser = { username: 'anonymous', isAuthenticated: false };
	setAuthState('unauthenticated');
	updateUserInterface();
	updateLocalStateAndUI([]);
	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	console.log('Client session state cleared.');

	const linkListElement = document.getElementById('linkList');
	if (linkListElement) {
		linkListElement.classList.remove('list-visible');
	}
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

	usernameInput.addEventListener('input', () => {
		hideAuthError();
	});

	const clearPasswordValidation = () => {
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
			hideAuthError();

			const username = usernameInput?.value;
			const password = passwordField?.value;

			if (!username || !password) {
				if (!username) {
					usernameInput.setCustomValidity('Username is required');
					authForm.reportValidity();
					return;
				}

				if (!password) {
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

				await initializeAppAuth();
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
					if (rawMessage.includes('username already exists') || rawMessage.includes('user exists')) {
						errorMessage = 'Username is already taken. Please choose another.';
					}
				}
				showAuthError(errorMessage);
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
		.then(() => {
			UI.showStatusMessage('Logged out successfully');
		})
		.catch((error) => {
			console.error('Logout API call failed:', error);
			UI.showError('Logout failed on server, but you are logged out locally.');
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
	const clearAllEventsBtn = document.getElementById('clearAllEventsBtn') as HTMLButtonElement | null;

	if (!userDialog || !accountUsername || !logoutBtn || !deleteAccountBtn || !clearAllEventsBtn) return;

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

	clearAllEventsBtn.addEventListener('click', () => {
		// Confirmation is handled within handleClearAll
		handleClearAll();
		// Optionally close the dialog, or let handleClearAll manage UI updates
		userDialog.close();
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
	const clearAllEventsBtn = document.getElementById('clearAllEventsBtn') as HTMLButtonElement | null;

	if (!userDialog || !accountUsername || !clearAllEventsBtn) return;

	accountUsername.textContent = currentUser.username;

	// Enable/disable "Clear All Events" button based on localEntries
	clearAllEventsBtn.disabled = localEntries.length === 0;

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

document.addEventListener('DOMContentLoaded', () => {
	ThemeManager.init();
	UI.initEventDelegation();
	// initializePhoton();

	initializeAppAuth().catch((error) => {
		console.error('Critical error during app initialization:', error);
		clearClientSessionState();
		UI.showError('App failed to initialize properly.');
	});

	const linkInput = document.getElementById('linkInput') as HTMLInputElement | null;
	if (linkInput) {
		linkInput.addEventListener('input', handleInputValidation);
		// Use the utility from utils.ts for paste handling
		linkInput.addEventListener('paste', async (event: ClipboardEvent) => {
			await handleDirectPasteImage(event, handlePhotoUpload);
			// If handleDirectPasteImage returns false (no image handled),
			// the default text paste will occur, and the 'input' event
			// will trigger handleInputValidation.
		});
		handleInputValidation(); // Initial validation check
	}

	const linkForm = document.getElementById('linkForm') as HTMLFormElement | null;
	if (linkForm) {
		// Handle direct link submission
		linkForm.addEventListener('submit', handleSubmit);
	}

	const pasteButton = document.getElementById('pasteButton') as HTMLButtonElement | null;
	if (pasteButton) {
		pasteButton.addEventListener('click', handlePaste);
	}

	const uploadPhotoButton = document.getElementById('uploadPhotoButton') as HTMLButtonElement | null;
	const photoInput = document.getElementById('photoInput') as HTMLInputElement | null;

	if (uploadPhotoButton && photoInput) {
		uploadPhotoButton.addEventListener('click', () => {
			photoInput.click(); // Trigger hidden file input
		});

		photoInput.addEventListener('change', (event) => {
			const files = (event.target as HTMLInputElement).files;
			if (files && files.length > 0) {
				handlePhotoUpload(files[0]);
				// Reset file input to allow uploading the same file again if needed
				photoInput.value = '';
			}
		});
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
});

export { handleDelete, showImagePreview, closeImageDialog };
