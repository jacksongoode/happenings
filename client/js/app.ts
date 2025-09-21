import type { LinkEntry } from "../../common/types";
import { API } from "./api";
import {
	$currentUser,
	$localEntries,
	setAuthenticatedUser,
	setLocalEntries,
} from "./state";
import ThemeManager from "./theme";
import { UI } from "./ui";
import {
	compareUrls,
	handleDirectPasteImage,
	isValidUrl,
	normalizeEventUrl,
} from "./utils";

// Domains that require the image proxy due to CORS or other issues
const PROXY_REQUIRED_DOMAINS: string[] = ["instagram.com", ".cdninstagram.com"];

/**
 * Fetches initial data from the API and populates the local state.
 */
export const initializeData = async () => {
	try {
		const entries: LinkEntry[] = await API.get();
		setLocalEntries(entries);
	} catch (error) {
		console.error("Failed to initialize data:", error);
		UI.showError("Failed to load initial events");
		const linkListElement = document.getElementById("linkList");
		if (linkListElement) {
			linkListElement.classList.remove("list-visible");
		}
	}
};

/**
 * Performs an optimistic UI update, followed by an API call.
 * Handles success and error cases, reverting the UI on failure.
 * @param optimisticUpdateFn Function to update the UI optimistically.
 * @param apiCallFn Function that performs the API call.
 * @param processSuccessFn Function to process the successful API response.
 * @param successMessage Message to show on success.
 * @param errorMessagePrefix Prefix for the error message on failure.
 */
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

		if (response !== undefined) {
			UI.showStatusMessage(successMessage);
		}
	} catch (error: any) {
		UI.showError(`${errorMessagePrefix}: ${error?.message || "Unknown error"}`);
		console.warn("Optimistic update failed, reverting with full refresh.");

		if (
			optimisticData &&
			typeof optimisticData === "object" &&
			"id" in optimisticData
		) {
			const tempEntryId = optimisticData.id;
			const cleanedEntries = $localEntries
				.get()
				.filter((entry) => entry.id !== tempEntryId);
			setLocalEntries(cleanedEntries);
		} else {
			console.warn(
				"Could not identify temporary entry ID for immediate removal.",
			);
		}

		await initializeData();
	}
}

/**
 * Validates the URL input field and enables/disables the submit button.
 */
function handleInputValidation() {
	const input = document.getElementById("linkInput") as HTMLInputElement | null;
	const submitBtn = document.querySelector(
		'form button[type="submit"]',
	) as HTMLButtonElement | null;
	if (!input || !submitBtn) return;

	submitBtn.disabled = !isValidUrl(input.value.trim());
}

/**
 * Handles the submission of a new URL from the input form.
 */
async function handleSubmit(e: Event) {
	e.preventDefault();
	const input = document.getElementById("linkInput") as HTMLInputElement | null;
	if (!input) return UI.showError("Input field not found");
	const url = input.value.trim();
	if (!isValidUrl(url)) return UI.showError("Please enter a valid URL");
	const normalizedUrl = normalizeEventUrl(url);
	if (!normalizedUrl) return UI.showError("Could not process this URL");

	const exists = $localEntries
		.get()
		.some((entry) => compareUrls(entry.url, normalizedUrl));
	if (exists) {
		UI.showStatusMessage("Link already exists in your list.");
		input.focus();
		return;
	}

	UI.clearInput();
	handleInputValidation();

	const tempId = `temp-${Date.now()}`;
	const loadingEntry: LinkEntry = {
		id: tempId,
		url: normalizedUrl,
		details: null,
	};
	const ANALYSIS_TIMEOUT_MS = 15000;

	await performOptimisticListUpdate(
		() => {
			setLocalEntries([loadingEntry, ...$localEntries.get()]);
			UI.showStatusMessage("Analyzing event...");
			return loadingEntry;
		},
		async () => {
			const timeoutPromise = new Promise<never>((_, reject) =>
				setTimeout(
					() => reject(new Error(`Analysis timed out`)),
					ANALYSIS_TIMEOUT_MS,
				),
			);
			return await Promise.race([API.addLink(normalizedUrl), timeoutPromise]);
		},
		(response, optimisticEntry) => {
			const finalEntry = response;
			if (finalEntry?.id) {
				const currentEntries = $localEntries.get();
				const updatedEntries = currentEntries.map((entry) =>
					entry.id === optimisticEntry.id ? finalEntry : entry,
				);
				setLocalEntries(updatedEntries);
			}
		},
		"Event added successfully from link",
		"Failed to add event from link",
	);
}

/**
 * Handles the photo upload process, from selection to analysis.
 * @param file The image file to upload.
 */
async function handlePhotoUpload(file: File) {
	if (!file) return UI.showError("No photo selected");

	UI.clearInput();
	handleInputValidation();

	const tempId = `temp-photo-${Date.now()}`;
	const tempImageUrl = URL.createObjectURL(file);
	const loadingEntry: LinkEntry = {
		id: tempId,
		url: `photo://${file.name}`,
		details: null,
		tempPreviewUrl: tempImageUrl,
	};
	const ANALYSIS_TIMEOUT_MS = 20000;

	await performOptimisticListUpdate(
		() => {
			setLocalEntries([loadingEntry, ...$localEntries.get()]);
			UI.showStatusMessage("Compressing photo...");
			return loadingEntry;
		},
		async () => {
			const timeoutPromise = new Promise<never>((_, reject) =>
				setTimeout(
					() => reject(new Error(`Photo analysis timed out`)),
					ANALYSIS_TIMEOUT_MS,
				),
			);
			try {
				const MAX_FILE_SIZE_MB = 10;
				if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
					throw new Error(
						`Original photo too large (${(file.size / 1024 / 1024).toFixed(2)}MB). Max ${MAX_FILE_SIZE_MB}MB allowed.`,
					);
				}
				UI.showStatusMessage("Uploading photo...");
				const uploadResult = await API.uploadPhoto(file, file.name);
				const r2Key = uploadResult.key;
				UI.showStatusMessage("Analyzing photo...");
				return await Promise.race([
					API.analyzePhotoByKey(r2Key, file.name),
					timeoutPromise,
				]);
			} catch (error) {
				URL.revokeObjectURL(tempImageUrl);
				throw error;
			}
		},
		(response, optimisticEntry) => {
			const finalEntry = response;
			if (optimisticEntry.tempPreviewUrl) {
				URL.revokeObjectURL(optimisticEntry.tempPreviewUrl);
			}
			const currentEntries = $localEntries.get();
			if (finalEntry?.id) {
				const updatedEntries = currentEntries.map((entry) =>
					entry.id === optimisticEntry.id ? finalEntry : entry,
				);
				setLocalEntries(updatedEntries);
			} else {
				setLocalEntries(
					currentEntries.filter((entry) => entry.id !== optimisticEntry.id),
				);
			}
		},
		"Photo added successfully",
		"Failed to add photo",
	);
}

/**
 * Handles the deletion of an event by its ID.
 * @param {string} id - The ID of the event to delete.
 */
export async function handleDeleteById(id: string) {
	const currentEntries = $localEntries.get();
	const entryToDelete = currentEntries.find((entry) => entry.id === id);

	if (!entryToDelete) {
		console.error("Attempted to delete non-existent entry:", id);
		UI.showError("Cannot delete event: Not found");
		return;
	}

	await performOptimisticListUpdate(
		() => {
			const optimisticEntries = currentEntries.filter(
				(entry) => entry.id !== id,
			);
			setLocalEntries(optimisticEntries);
			UI.showStatusMessage("Deleting event...");
			return {
				deletedEntryData: { ...entryToDelete },
				originalIndex: currentEntries.findIndex((e) => e.id === id),
			};
		},
		() => API.delete([id]), // Always pass an array
		() => {},
		"Event deleted",
		"Failed to delete event",
	);
}

/**
 * Handles the clearing of all events after user confirmation.
 */
async function handleClearAll() {
	if (
		!confirm(
			"Are you sure you want to clear all events? This cannot be undone.",
		)
	)
		return;

	await performOptimisticListUpdate(
		() => {
			const originalEntries = [...$localEntries.get()];
			setLocalEntries([]);
			UI.showStatusMessage("Clearing all events...");
			return originalEntries;
		},
		() => API.clearAll(),
		() => {},
		"All events cleared",
		"Failed to clear all events",
	);
}

export function showImagePreview(imageUrl: string, title?: string) {
	const dialog = document.querySelector(
		".image-dialog",
	) as HTMLDialogElement | null;
	const img = dialog?.querySelector("img") as HTMLImageElement | null;
	if (!dialog || !img) return;

	dialog.classList.add("loading");
	dialog.showModal();

	img.style.opacity = "0";

	img.onload = () => {
		dialog.classList.remove("loading");
		img.style.opacity = "1";
	};

	img.onerror = () => {
		dialog.classList.remove("loading");
		img.alt = "Failed to load image";
		img.style.opacity = "1";
	};

	img.alt = title || "Event preview";

	const determineImageSource = (url: string | null | undefined): string => {
		if (!url) {
			img.alt = "Image not available";
			return "";
		}
		if (url.startsWith("/images/") || url.startsWith("blob:")) {
			return url;
		}
		if (url.startsWith("http")) {
			try {
				const hostname = new URL(url).hostname;
				const requiresProxy = PROXY_REQUIRED_DOMAINS.some((domain) =>
					domain.startsWith(".")
						? hostname.endsWith(domain)
						: hostname === domain,
				);
				if (requiresProxy) {
					return `/api/proxy?url=${encodeURIComponent(url)}`;
				}
			} catch (e) {
				console.warn(
					`Failed to parse URL, falling back to direct load: ${url}`,
					e,
				);
			}
			return url;
		}
		console.warn(
			`Using direct source for potentially relative/unknown URL format: ${url}`,
		);
		return url;
	};

	img.src = determineImageSource(imageUrl);
}

export function closeImageDialog() {
	const dialog = document.querySelector(
		".image-dialog",
	) as HTMLDialogElement | null;
	const img = dialog?.querySelector("img") as HTMLImageElement | null;
	if (!dialog) return;

	dialog.close();

	if (img) {
		setTimeout(() => {
			img.src = "";
			img.style.opacity = "0";
		}, 50);
	}
}

/**
 * Sets up a dialog with a trigger button.
 * @param dialogId The ID of the dialog element.
 * @param triggerButtonId The ID of the button that triggers the dialog.
 */
function setupDialog(dialogId: string, triggerButtonId: string) {
	const dialog = document.getElementById(dialogId) as HTMLDialogElement | null;
	const trigger = document.getElementById(
		triggerButtonId,
	) as HTMLButtonElement | null;
	if (!dialog || !trigger) return;

	trigger.addEventListener("click", () => {
		const isDarkMode = document.documentElement.classList.contains("dark");
		dialog.classList.toggle("dark", isDarkMode);
		dialog.showModal();
	});

	dialog.addEventListener("click", (e: MouseEvent) => {
		if (e.target === dialog) dialog.close();
	});

	dialog.addEventListener("cancel", (e: Event) => {
		e.preventDefault();
		dialog.close();
	});
}

/**
 * Handles pasting text from the clipboard into the input field.
 */
async function handlePaste() {
	try {
		if (navigator.clipboard?.readText) {
			const text = await navigator.clipboard.readText();
			if (text) {
				const input = document.getElementById(
					"linkInput",
				) as HTMLInputElement | null;
				if (input) {
					input.value = text;
				}
				UI.showStatusMessage("Pasted from clipboard");
				handleInputValidation();
			}
		}
	} catch (error) {
		console.error("Paste failed:", error);
	}
}

/**
 * Initializes the application's authentication state on startup.
 */
async function initializeAppAuth() {
	const user = $currentUser.get();
	let optimisticallyLoadedEntries = false;

	if (user?.isAuthenticated) {
		console.log("Found stored user data for", user.username);
		setAuthenticatedUser(user);

		const cachedEntries = $localEntries.get();
		if (cachedEntries.length > 0) {
			console.log("Found cached entries for user.");
			optimisticallyLoadedEntries = true;
		}
		initializeData().catch(console.error);
	} else {
		// Keep current UI state to avoid unauthenticated flash; server check will correct.
		console.log("No user data found.");
	}

	try {
		const serverUser = await API.getUser();
		const localUser = $currentUser.get();

		if (serverUser?.isAuthenticated) {
			if (
				!localUser.isAuthenticated ||
				localUser.username !== serverUser.username
			) {
				console.log(
					"Auth state corrected by server: Authenticated as",
					serverUser.username,
				);
				setAuthenticatedUser(serverUser);
				initializeData().catch(console.error);
			} else {
				console.log(
					"Auth verified: Server confirmed state for",
					localUser.username,
				);
				if (user && !optimisticallyLoadedEntries) {
					initializeData().catch(console.error);
				}
			}
		} else {
			if (localUser.isAuthenticated) {
				console.log("Auth state corrected by server: Unauthenticated.");
				clearClientSessionState();
			} else {
				console.log("Auth verified: Server confirmed unauthenticated state.");
				setLocalEntries([]);
			}
		}
	} catch (error) {
		console.error("API auth verification failed:", error);
		if (user?.isAuthenticated) {
			console.warn(
				"Maintaining optimistic authenticated state despite API error for user verification.",
			);
		} else {
			clearClientSessionState();
		}
	}
}

/**
 * Clears the client-side session state (user and entries).
 */
function clearClientSessionState() {
	setAuthenticatedUser(null);
	setLocalEntries([]);
	console.log("Client session state cleared.");

	const linkListElement = document.getElementById("linkList");
	if (linkListElement) {
		linkListElement.classList.remove("list-visible");
	}
}

/**
 * Sets up the authentication dialog, including form submission and UI toggling.
 */
function setupAuthDialog() {
	const authDialog = document.getElementById(
		"authDialog",
	) as HTMLDialogElement | null;
	const userButton = document.getElementById(
		"userButton",
	) as HTMLButtonElement | null;
	const authForm = document.getElementById(
		"authForm",
	) as HTMLFormElement | null;
	const authTitle = document.getElementById("authTitle") as HTMLElement | null;
	const authToggleBtn = document.getElementById(
		"authToggleBtn",
	) as HTMLButtonElement | null;
	const submitAuthBtn = document.getElementById(
		"submitAuthBtn",
	) as HTMLButtonElement | null;
	const emojiPickerBtn = document.getElementById(
		"emojiPickerBtn",
	) as HTMLButtonElement | null;
	const emojiPickerContainer = document.getElementById(
		"emojiPickerContainer",
	) as HTMLElement | null;
	const passwordField = document.getElementById(
		"password",
	) as HTMLInputElement | null;
	const usernameInput = document.getElementById(
		"username",
	) as HTMLInputElement | null;

	if (
		!authDialog ||
		!userButton ||
		!authForm ||
		!usernameInput ||
		!passwordField
	) {
		console.error("Auth dialog essential elements not found.");
		return;
	}

	let emojiPickerLoaded = false;
	const preloadEmojiPicker = () => {
		if (!emojiPickerLoaded) {
			emojiPickerLoaded = true;
			import("emoji-picker-element");
		}
	};

	const resetAuthForm = () => {
		authForm.reset();
		authForm.dataset.mode = "login";
		if (authTitle) authTitle.textContent = "Sign In";
		if (submitAuthBtn) submitAuthBtn.textContent = "Login";
		if (authToggleBtn) authToggleBtn.textContent = "New user? Create account";
		if (emojiPickerBtn) emojiPickerBtn.textContent = "😀";
		if (emojiPickerContainer) emojiPickerContainer.classList.add("hidden");
		hideAuthError();
		passwordField.value = "";
	};

	authForm.dataset.mode = "login";

	userButton.addEventListener("click", () => {
		if ($currentUser.get().isAuthenticated) {
			showUserDialog();
		} else {
			preloadEmojiPicker();
			resetAuthForm();
			authDialog.showModal();
		}
	});

	authDialog.addEventListener("click", (e: MouseEvent) => {
		if (e.target === authDialog) {
			authDialog.close();
			resetAuthForm();
		}
	});

	authDialog.addEventListener("cancel", (e: Event) => {
		e.preventDefault();
		authDialog.close();
		resetAuthForm();
	});

	usernameInput.addEventListener("input", () => {
		hideAuthError();
		if (usernameInput.setCustomValidity) usernameInput.setCustomValidity("");
	});

	const showValidationError = (message: string) => {
		if (usernameInput.setCustomValidity && authForm.reportValidity) {
			usernameInput.setCustomValidity(message);
			authForm.reportValidity();
		} else {
			alert(message);
		}
	};

	if (authToggleBtn && submitAuthBtn && authTitle) {
		authToggleBtn.addEventListener("click", () => {
			const isLogin = authForm.dataset.mode === "login";
			authForm.dataset.mode = isLogin ? "register" : "login";

			if (isLogin) {
				authTitle.textContent = "Create Account";
				submitAuthBtn.textContent = "Register";
				authToggleBtn.textContent = "Already have an account? Sign in";
			} else {
				authTitle.textContent = "Sign In";
				submitAuthBtn.textContent = "Login";
				authToggleBtn.textContent = "New user? Create account";
			}

			hideAuthError();
		});
	}

	if (submitAuthBtn) {
		authForm.addEventListener("submit", async (e: SubmitEvent) => {
			e.preventDefault();
			hideAuthError();

			const username = usernameInput?.value;
			const password = passwordField?.value;

			if (!username && !password) {
				showValidationError("Username and emoji password are required");
				return;
			}
			if (!username) {
				showValidationError("Username is required");
				return;
			}
			if (!password) {
				showValidationError("Please select an emoji as your password");
				return;
			}

			try {
				submitAuthBtn.disabled = true;
				submitAuthBtn.textContent =
					authForm.dataset.mode === "register"
						? "Creating..."
						: "Signing in...";

				const authMethod =
					authForm.dataset.mode === "register" ? API.register : API.login;
				const response = await authMethod(username, password);

				authDialog.close();
				resetAuthForm();
				API.clearUserCache();

				setAuthenticatedUser(response);

				if (
					authForm.dataset.mode === "register" ||
					authForm.dataset.mode === "login"
				) {
					UI.showStatusMessage(`Welcome, ${response.username}!`);
				}

				await initializeAppAuth();
			} catch (error: any) {
				let errorMessage = "Authentication failed. Please try again.";
				const rawMessage = error?.message?.toLowerCase() || "";

				if (error?.response?.status === 401) {
					errorMessage =
						"Invalid username or password. Please check your credentials.";
				} else if (authForm.dataset.mode === "login") {
					if (
						rawMessage.includes("user not found") ||
						rawMessage.includes("no user")
					) {
						errorMessage =
							"Account does not exist. Please check the username or register.";
					} else if (
						rawMessage.includes("invalid credentials") ||
						rawMessage.includes("incorrect password")
					) {
						errorMessage = "Incorrect password. Please try again.";
					}
				} else {
					if (
						rawMessage.includes("username already exists") ||
						rawMessage.includes("user exists")
					) {
						errorMessage = "Username is already taken. Please choose another.";
					}
				}
				showValidationError(errorMessage);
			} finally {
				submitAuthBtn.disabled = false;
				submitAuthBtn.textContent =
					authForm.dataset.mode === "register" ? "Register" : "Login";
			}
		});
	}

	if (emojiPickerBtn && emojiPickerContainer && passwordField) {
		let picker: any;
		let pickerVisible = false;

		const updatePickerTheme = () => {
			if (!picker) return;

			const isDark = document.documentElement.classList.contains("dark");
			picker.classList.toggle("dark", isDark);
			picker.classList.toggle("light", !isDark);
		};

		const adjustPickerWidth = () => {
			if (!picker) return;
			const dialogWidth = authDialog.offsetWidth;
			if (dialogWidth > 0) {
				emojiPickerContainer.style.width = `${dialogWidth - 48}px`;
			}
		};

		emojiPickerBtn.addEventListener("click", () => {
			if (!picker) {
				picker = document.createElement("emoji-picker");
				updatePickerTheme();

				picker.addEventListener("emoji-click", (event: any) => {
					passwordField.value = event.detail.unicode;
					emojiPickerBtn.textContent = event.detail.unicode;
					emojiPickerContainer.classList.add("hidden");
					pickerVisible = false;

					hideAuthError();
				});

				emojiPickerContainer.appendChild(picker);
			}

			pickerVisible = true;
			emojiPickerContainer.classList.remove("hidden");

			adjustPickerWidth();
		});

		const themeObserver = new MutationObserver((mutations) => {
			mutations.forEach((mutation) => {
				if (mutation.attributeName === "class") {
					updatePickerTheme();
				}
			});
		});

		themeObserver.observe(document.documentElement, { attributes: true });

		document.addEventListener("click", (e: MouseEvent) => {
			const target = e.target as Node | null;
			if (
				pickerVisible &&
				!emojiPickerContainer.classList.contains("hidden") &&
				!emojiPickerBtn.contains(target) &&
				!emojiPickerContainer.contains(target)
			) {
				emojiPickerContainer.classList.add("hidden");
				pickerVisible = false;
			}
		});
	}
}

/**
 * Hides any validation error messages on the authentication form.
 */
function hideAuthError() {
	const usernameInput = document.getElementById(
		"username",
	) as HTMLInputElement | null;
	if (usernameInput?.setCustomValidity) usernameInput.setCustomValidity("");
}

/**
 * Handles the user logout process.
 */
function handleLogout() {
	UI.showStatusMessage("Logging out...");

	clearClientSessionState();
	API.clearUserCache();

	API.logout()
		.then(() => {
			UI.showStatusMessage("Logged out successfully");
		})
		.catch((error) => {
			console.error("Logout API call failed:", error);
			UI.showError("Logout failed on server, but you are logged out locally.");
		});
}

/**
 * Sets up the image preview dialog.
 */
function setupImageDialog() {
	const imageDialog = document.querySelector(
		".image-dialog",
	) as HTMLDialogElement | null;
	if (!imageDialog) return;

	imageDialog.addEventListener("click", (e: MouseEvent) => {
		const target = e.target as Element | null;
		if (!target?.closest("img")) closeImageDialog();
	});

	imageDialog.addEventListener("cancel", (e: Event) => {
		e.preventDefault();
		closeImageDialog();
	});
}

/**
 * Sets up the user dialog for account management.
 */
function setupUserDialog() {
	const userDialog = document.getElementById(
		"userDialog",
	) as HTMLDialogElement | null;
	const accountUsername = document.getElementById(
		"accountUsername",
	) as HTMLElement | null;
	const logoutBtn = document.getElementById(
		"logoutBtn",
	) as HTMLButtonElement | null;
	const deleteAccountBtn = document.getElementById(
		"deleteAccountBtn",
	) as HTMLButtonElement | null;
	const clearAllEventsBtn = document.getElementById(
		"clearAllEventsBtn",
	) as HTMLButtonElement | null;

	if (
		!userDialog ||
		!accountUsername ||
		!logoutBtn ||
		!deleteAccountBtn ||
		!clearAllEventsBtn
	)
		return;

	userDialog.addEventListener("click", (e: MouseEvent) => {
		if (e.target === userDialog) userDialog.close();
	});

	userDialog.addEventListener("cancel", (e: Event) => {
		e.preventDefault();
		userDialog.close();
	});

	logoutBtn.addEventListener("click", () => {
		userDialog.close();
		handleLogout();
	});

	clearAllEventsBtn.addEventListener("click", () => {
		handleClearAll();
		userDialog.close();
	});

	deleteAccountBtn.addEventListener("click", () => {
		if (
			confirm(
				"Are you sure you want to delete your account? This action cannot be undone.",
			)
		) {
			handleDeleteAccount();
			userDialog.close();
		}
	});
}

/**
 * Shows the user dialog with current user information.
 */
function showUserDialog() {
	const userDialog = document.getElementById(
		"userDialog",
	) as HTMLDialogElement | null;
	const accountUsername = document.getElementById(
		"accountUsername",
	) as HTMLElement | null;
	const clearAllEventsBtn = document.getElementById(
		"clearAllEventsBtn",
	) as HTMLButtonElement | null;

	if (!userDialog || !accountUsername || !clearAllEventsBtn) return;

	const user = $currentUser.get();
	accountUsername.textContent = user.username;
	clearAllEventsBtn.disabled = $localEntries.get().length === 0;

	const isDarkMode = document.documentElement.classList.contains("dark");
	userDialog.classList.toggle("dark", isDarkMode);

	userDialog.showModal();
}

/**
 * Handles the account deletion process.
 */
async function handleDeleteAccount() {
	try {
		UI.showStatusMessage("Deleting account...");
		await API.deleteAccount();
		UI.showStatusMessage("Account deleted successfully");
		clearClientSessionState();
		API.clearUserCache();
	} catch (error: any) {
		console.error("Account deletion failed:", error);
		UI.showError(error?.message || "Failed to delete account");
	}
}

/**
 * Shows the calendar subscription dialog and fetches the user's calendar URL.
 */
async function showCalendarDialog() {
	const dialog = document.getElementById(
		"calendarDialog",
	) as HTMLDialogElement | null;
	const urlInput = document.getElementById(
		"calendarUrlInput",
	) as HTMLInputElement | null;
	const copyBtn = document.getElementById(
		"copyCalendarUrlBtn",
	) as HTMLButtonElement | null;
	const regenBtn = document.getElementById(
		"regenerateTokenBtn",
	) as HTMLButtonElement | null;
	const closeBtn = document.getElementById(
		"closeCalendarDialogBtn",
	) as HTMLButtonElement | null;

	if (!dialog || !urlInput || !copyBtn || !regenBtn || !closeBtn) {
		console.error("Calendar dialog elements not found");
		UI.showError("Could not open calendar dialog.");
		return;
	}

	urlInput.value = "";
	urlInput.placeholder = "Loading URL...";
	copyBtn.disabled = true;
	regenBtn.disabled = true;

	const isDarkMode = document.documentElement.classList.contains("dark");
	dialog.classList.toggle("dark", isDarkMode);
	dialog.showModal();

	const updateUrlDisplay = (url: string) => {
		urlInput.value = url;
		urlInput.placeholder = "Failed to load URL";
		copyBtn.disabled = false;
		regenBtn.disabled = false;
		copyBtn.textContent = "📋";
	};

	try {
		const calendarUrl = await API.getCalendarUrl();
		updateUrlDisplay(calendarUrl);
	} catch (error: any) {
		console.error("Failed to get calendar URL:", error);
		UI.showError(error?.message || "Failed to load calendar URL");
		urlInput.placeholder = "Error loading URL";
		regenBtn.disabled = false;
	}

	copyBtn.onclick = () => {
		if (navigator.clipboard && urlInput.value) {
			navigator.clipboard
				.writeText(urlInput.value)
				.then(() => {
					copyBtn.textContent = "✅";
					setTimeout(() => {
						copyBtn.textContent = "📋";
					}, 1500);
				})
				.catch((err) => {
					console.error("Failed to copy URL:", err);
					UI.showError("Failed to copy URL");
				});
		} else {
			UI.showError("Clipboard not available or no URL to copy.");
		}
	};

	regenBtn.onclick = async () => {
		if (!confirm("Regenerating the URL will invalidate the old one. Continue?"))
			return;

		copyBtn.disabled = true;
		regenBtn.disabled = true;
		urlInput.value = "";
		urlInput.placeholder = "Regenerating URL...";

		try {
			const newUrl = await API.regenerateCalendarToken();
			updateUrlDisplay(newUrl);
			UI.showStatusMessage("Calendar URL regenerated");
		} catch (error: any) {
			console.error("Failed to regenerate token:", error);
			UI.showError(error?.message || "Failed to regenerate URL");
			urlInput.placeholder = "Error regenerating URL";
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

document.addEventListener("DOMContentLoaded", () => {
	ThemeManager.init();
	UI.initEventDelegation();

	initializeAppAuth().catch((error) => {
		console.error("Critical error during app initialization:", error);
		clearClientSessionState();
		UI.showError("App failed to initialize properly.");
	});

	$currentUser.subscribe((user) => {
		const userButton = document.getElementById(
			"userButton",
		) as HTMLButtonElement | null;
		if (!userButton) return;

		userButton.innerHTML = user.isAuthenticated
			? user.username.charAt(0).toUpperCase()
			: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-log-in-icon lucide-log-in"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/></svg>';
		userButton.title = user.isAuthenticated
			? `Signed in as ${user.username}`
			: "Sign In";
		userButton.classList.toggle("authenticated-user", user.isAuthenticated);
	});

	const linkInput = document.getElementById(
		"linkInput",
	) as HTMLInputElement | null;
	if (linkInput) {
		linkInput.addEventListener("input", handleInputValidation);
		linkInput.addEventListener("paste", async (event: ClipboardEvent) => {
			await handleDirectPasteImage(event, handlePhotoUpload);
		});
		handleInputValidation();
	}

	const linkForm = document.getElementById(
		"linkForm",
	) as HTMLFormElement | null;
	if (linkForm) {
		linkForm.addEventListener("submit", handleSubmit);
	}

	const pasteButton = document.getElementById(
		"pasteButton",
	) as HTMLButtonElement | null;
	if (pasteButton) {
		pasteButton.addEventListener("click", handlePaste);
	}

	const uploadPhotoButton = document.getElementById(
		"uploadPhotoButton",
	) as HTMLButtonElement | null;
	const photoInput = document.getElementById(
		"photoInput",
	) as HTMLInputElement | null;

	if (uploadPhotoButton && photoInput) {
		uploadPhotoButton.addEventListener("click", () => {
			photoInput.click();
		});

		photoInput.addEventListener("change", (event) => {
			const files = (event.target as HTMLInputElement).files;
			if (files && files.length > 0) {
				handlePhotoUpload(files[0]);
				photoInput.value = "";
			}
		});
	}

	setupAuthDialog();
	setupDialog("infoDialog", "titleInfoButton");
	setupImageDialog();
	setupUserDialog();

	const signInPromptBtn = document.getElementById(
		"signInPromptBtn",
	) as HTMLButtonElement | null;
	if (signInPromptBtn) {
		signInPromptBtn.addEventListener("click", () => {
			const authDialog = document.getElementById(
				"authDialog",
			) as HTMLDialogElement | null;
			if (authDialog) {
				const userButton = document.getElementById("userButton");
				if (userButton) {
					userButton.click();
				}
			}
		});
	}

	const calendarButton = document.getElementById(
		"calendarButton",
	) as HTMLButtonElement | null;
	if (calendarButton) {
		calendarButton.addEventListener("click", showCalendarDialog);
	}
});
