import type { LinkEntry } from "../../common/types";
import { API } from "./api";
import { API_CONFIG, IMAGE_CONFIG } from "./constants";
/**
 * Fetches initial data from the API and populates the local state.
 */
import { initIcons } from "./icons";
import {
	compressImage,
	formatFileSize,
	getOptimalFormat,
} from "./image-compress";
import {
	$currentUser,
	$localEntries,
	mergeInitialEntries,
	setAuthenticatedUser,
	setLocalEntries,
	trackRecentlyAdded,
	USER_ENTRIES_STORAGE_KEY,
} from "./state";
import ThemeManager from "./theme";
import { UI } from "./ui";
import {
	compareUrls,
	getImageProxyUrl,
	handleDirectPasteImage,
	isValidUrl,
	normalizeEventUrl,
} from "./utils";

/**
 * Helper to get a DOM element and throw a clear error if not found.
 * Reduces repetitive null checks for essential UI elements.
 */
function getRequiredElement<T extends HTMLElement>(id: string): T {
	const element = document.getElementById(id) as T | null;
	if (!element) {
		throw new Error(`Required element with ID "${id}" not found.`);
	}
	return element;
}

export const initializeData = async () => {
	try {
		const entries: LinkEntry[] = await API.get();
		mergeInitialEntries(entries);
	} catch (error) {
		console.error("Failed to initialize data:", error);
		UI.emit("statusUpdate", {
			message: "Failed to load initial events",
			isError: true,
		});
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
			UI.emit("statusUpdate", { message: successMessage });
		}
	} catch (error: any) {
		UI.emit("statusUpdate", {
			message: `${errorMessagePrefix}: ${error?.message || "Unknown error"}`,
			isError: true,
		});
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
	const input = getRequiredElement<HTMLInputElement>("linkInput");
	const url = input.value.trim();

	if (!isValidUrl(url)) {
		return UI.emit("statusUpdate", {
			message: "Please enter a valid URL",
			isError: true,
		});
	}

	const normalizedUrl = normalizeEventUrl(url);
	if (!normalizedUrl) {
		return UI.emit("statusUpdate", {
			message: "Could not process this URL",
			isError: true,
		});
	}

	const exists = $localEntries
		.get()
		.some((entry) => compareUrls(entry.url, normalizedUrl));
	if (exists) {
		UI.emit("statusUpdate", { message: "Link already exists in your list" });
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

	await performOptimisticListUpdate(
		() => {
			setLocalEntries([loadingEntry, ...$localEntries.get()]);
			UI.emit("entryAdded", tempId); // Announce the new entry
			UI.emit("statusUpdate", { message: "Analyzing event..." });
			return loadingEntry;
		},
		async () => {
			const timeoutPromise = new Promise<never>((_, reject) =>
				setTimeout(
					() => reject(new Error("Analysis timed out")),
					API_CONFIG.TIMEOUTS.LINK_ANALYSIS,
				),
			);
			return await Promise.race([API.addLink(normalizedUrl), timeoutPromise]);
		},
		(response, optimisticEntry) => {
			const finalEntry = response;
			if (finalEntry?.id) {
				trackRecentlyAdded(finalEntry.id);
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
	if (!file) {
		return UI.emit("statusUpdate", {
			message: "No photo selected",
			isError: true,
		});
	}

	UI.clearInput();
	handleInputValidation();

	const tempId = `temp-photo-${Date.now()}`;
	const tempImageUrl = URL.createObjectURL(file);
	const loadingEntry: LinkEntry = {
		id: tempId,
		url: tempImageUrl, // Use blob URL as temporary ID/URL until server responds
		details: null,
		tempPreviewUrl: tempImageUrl,
	};

	await performOptimisticListUpdate(
		() => {
			setLocalEntries([loadingEntry, ...$localEntries.get()]);
			UI.emit("statusUpdate", { message: "Compressing photo..." });
			return loadingEntry;
		},
		async () => {
			const timeoutPromise = new Promise<never>((_, reject) =>
				setTimeout(
					() => reject(new Error("Photo analysis timed out")),
					API_CONFIG.TIMEOUTS.PHOTO_ANALYSIS,
				),
			);
			try {
				const maxBytes = IMAGE_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024;
				if (file.size > maxBytes) {
					throw new Error(
						`Original photo too large (${(file.size / 1024 / 1024).toFixed(2)}MB). Max ${IMAGE_CONFIG.MAX_FILE_SIZE_MB}MB allowed.`,
					);
				}

				// Compress image before upload
				UI.emit("statusUpdate", { message: "Compressing photo..." });
				const targetFormat = getOptimalFormat(file);
				const { blob, originalSize, compressedSize } = await compressImage(
					file,
					{
						maxWidth: IMAGE_CONFIG.COMPRESSION.MAX_WIDTH,
						maxHeight: IMAGE_CONFIG.COMPRESSION.MAX_HEIGHT,
						quality: IMAGE_CONFIG.COMPRESSION.QUALITY,
						targetFormat,
					},
				);

				const savings = ((1 - compressedSize / originalSize) * 100).toFixed(0);
				if (compressedSize < originalSize) {
					UI.emit("statusUpdate", {
						message: `Compressed ${formatFileSize(originalSize)} → ${formatFileSize(compressedSize)} (${savings}% smaller)`,
					});
				}

				UI.emit("statusUpdate", { message: "Uploading photo..." });
				const uploadResult = await API.uploadPhoto(blob, file.name);
				const r2Key = uploadResult.key;
				UI.emit("statusUpdate", { message: "Analyzing photo..." });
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
				trackRecentlyAdded(finalEntry.id);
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
	UI.emit("deleteEntry", id);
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
			UI.emit("statusUpdate", { message: "Clearing all events..." });
			return originalEntries;
		},
		() => API.clearAll(),
		() => {},
		"All events cleared",
		"Failed to clear all events",
	);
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
					const form = document.getElementById(
						"linkForm",
					) as HTMLFormElement | null;
					if (form) {
						form.requestSubmit();
					}
				}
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
	const localUser = $currentUser.get();
	if (localUser?.isAuthenticated) {
		setAuthenticatedUser(localUser);
		// Start fetching fresh data immediately if we have a local session
		initializeData().catch(console.error);
	}

	try {
		const serverUser = await API.getUser();
		if (serverUser?.isAuthenticated) {
			const prev = $currentUser.get();
			const sameUser =
				prev.isAuthenticated && prev.username === serverUser.username;

			if (!sameUser) {
				setLocalEntries([]);
				await initializeData();
			} else if (!localUser?.isAuthenticated) {
				// We weren't authed locally, but we are on the server
				await initializeData();
			}
			setAuthenticatedUser(serverUser);
		} else {
			clearClientSessionState();
		}
	} catch (error) {
		console.error("API auth verification failed:", error);
	}
}

/**
 * Clears the client-side session state (user and entries).
 */
function clearClientSessionState() {
	setAuthenticatedUser(null);
	setLocalEntries([]);
	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);

	const linkListElement = document.getElementById("linkList");
	if (linkListElement) {
		linkListElement.classList.remove("list-visible");
	}
}
/**
 * Handles the authentication form submission (Login or Register).
 */
async function handleAuthSubmit(
	authForm: HTMLFormElement,
	usernameInput: HTMLInputElement,
	passwordField: HTMLInputElement,
	authDialog: HTMLDialogElement,
	submitAuthBtn: HTMLButtonElement,
) {
	const username = usernameInput.value;
	const password = passwordField.value;

	if (!authForm.reportValidity()) return;

	if (!password) {
		usernameInput.setCustomValidity("Please select an emoji as your password");
		authForm.reportValidity();
		return;
	}

	try {
		submitAuthBtn.disabled = true;
		submitAuthBtn.textContent =
			authForm.dataset.mode === "register" ? "Creating..." : "Signing in...";

		const authMethod =
			authForm.dataset.mode === "register" ? API.register : API.login;
		const response = await authMethod(username, password);

		authDialog.close();
		API.clearUserCache();
		setAuthenticatedUser(response);

		UI.emit("statusUpdate", { message: `Welcome, ${response.username}!` });
		await initializeAppAuth();
	} catch (error: any) {
		let errorMessage = "Authentication failed. Please try again.";
		const rawMessage = error?.message?.toLowerCase() || "";

		if (rawMessage.includes("user not found")) {
			errorMessage = "Account does not exist. Please register.";
		} else if (rawMessage.includes("invalid credentials")) {
			errorMessage = "Incorrect password. Please try again.";
		} else if (rawMessage.includes("username already exists")) {
			errorMessage = "Username is already taken.";
		}

		usernameInput.setCustomValidity(errorMessage);
		authForm.reportValidity();
	} finally {
		submitAuthBtn.disabled = false;
		submitAuthBtn.textContent =
			authForm.dataset.mode === "register" ? "Register" : "Login";
	}
}

/**
 * Initializes and wires up the emoji picker password field.
 */
function setupEmojiPicker(
	emojiPickerBtn: HTMLElement,
	emojiPickerContainer: HTMLElement,
	passwordField: HTMLInputElement,
	authDialog: HTMLDialogElement,
) {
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
				const usernameInput = document.getElementById(
					"username",
				) as HTMLInputElement;
				if (usernameInput) usernameInput.setCustomValidity("");
			});
			emojiPickerContainer.appendChild(picker);
		}
		pickerVisible = true;
		emojiPickerContainer.classList.remove("hidden");
		adjustPickerWidth();
	});

	const themeObserver = new MutationObserver(() => updatePickerTheme());
	themeObserver.observe(document.documentElement, { attributes: true });

	document.addEventListener("click", (e: MouseEvent) => {
		const target = e.target as Node | null;
		if (
			pickerVisible &&
			!emojiPickerBtn.contains(target) &&
			!emojiPickerContainer.contains(target)
		) {
			emojiPickerContainer.classList.add("hidden");
			pickerVisible = false;
		}
	});
}

/**
 * Sets up the authentication dialog, including form submission and UI toggling.
 */
function setupAuthDialog() {
	const authDialog = getRequiredElement<HTMLDialogElement>("authDialog");
	const userButton = getRequiredElement<HTMLButtonElement>("userButton");
	const authForm = getRequiredElement<HTMLFormElement>("authForm");
	const authTitle = document.getElementById("authTitle");
	const authToggleBtn = document.getElementById("authToggleBtn");
	const submitAuthBtn = getRequiredElement<HTMLButtonElement>("submitAuthBtn");
	const emojiPickerBtn =
		getRequiredElement<HTMLButtonElement>("emojiPickerBtn");
	const emojiPickerContainer = getRequiredElement("emojiPickerContainer");
	const passwordField = getRequiredElement<HTMLInputElement>("password");
	const usernameInput = getRequiredElement<HTMLInputElement>("username");

	const resetAuthForm = () => {
		authForm.reset();
		authForm.dataset.mode = "login";
		if (authTitle) authTitle.textContent = "Sign In";
		submitAuthBtn.textContent = "Login";
		if (authToggleBtn) authToggleBtn.textContent = "New user? Create account";
		emojiPickerBtn.textContent = "😀";
		emojiPickerContainer.classList.add("hidden");
		usernameInput.setCustomValidity("");
		passwordField.value = "";
	};

	let emojiPickerLoaded = false;
	const preloadEmojiPicker = () => {
		if (!emojiPickerLoaded) {
			emojiPickerLoaded = true;
			import("emoji-picker-element");
		}
	};

	userButton.addEventListener("click", () => {
		if ($currentUser.get().isAuthenticated) {
			showUserDialog();
		} else {
			preloadEmojiPicker();
			resetAuthForm();
			authDialog.showModal();
		}
	});

	authDialog.addEventListener("click", (e) => {
		if (e.target === authDialog) authDialog.close();
	});

	authToggleBtn?.addEventListener("click", () => {
		const isLogin = authForm.dataset.mode === "login";
		authForm.dataset.mode = isLogin ? "register" : "login";
		if (authTitle)
			authTitle.textContent = isLogin ? "Create Account" : "Sign In";
		submitAuthBtn.textContent = isLogin ? "Register" : "Login";
		if (authToggleBtn) {
			authToggleBtn.textContent = isLogin
				? "Already have an account? Sign in"
				: "New user? Create account";
		}
		usernameInput.setCustomValidity("");
	});

	authForm.addEventListener("submit", (e) => {
		e.preventDefault();
		handleAuthSubmit(
			authForm,
			usernameInput,
			passwordField,
			authDialog,
			submitAuthBtn,
		);
	});

	setupEmojiPicker(
		emojiPickerBtn,
		emojiPickerContainer,
		passwordField,
		authDialog,
	);
}

/**
 * Hides any validation error messages on the authentication form.
 */
function _hideAuthError() {
	const usernameInput = document.getElementById(
		"username",
	) as HTMLInputElement | null;
	if (usernameInput?.setCustomValidity) usernameInput.setCustomValidity("");
}

/**
 * Handles the user logout process.
 */
function handleLogout() {
	UI.emit("statusUpdate", { message: "Logging out..." });

	clearClientSessionState();
	API.clearUserCache();

	API.logout()
		.then(() => {
			UI.emit("statusUpdate", { message: "Logged out successfully" });
		})
		.catch((error) => {
			console.error("Logout API call failed:", error);
			UI.emit("statusUpdate", {
				message: "Logout failed on server, but you are logged out locally.",
				isError: true,
			});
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

	UI._imageDialog = imageDialog;
	UI._imageDialogImg = imageDialog.querySelector("img") || null;

	const closeBtn = imageDialog.querySelector(".image-dialog-close");
	closeBtn?.addEventListener("click", (e: Event) => {
		e.stopPropagation();
		UI._closeImageDialog();
	});

	imageDialog.addEventListener("click", (e: MouseEvent) => {
		if (!(e.target as Element).closest("img")) UI._closeImageDialog();
	});

	imageDialog.addEventListener("cancel", () => UI._closeImageDialog());
}

/**
 * Cached user dialog elements
 */
let userDialogElements: {
	dialog: HTMLDialogElement;
	accountUsername: HTMLElement;
	logoutBtn: HTMLButtonElement;
	deleteAccountBtn: HTMLButtonElement;
	clearAllEventsBtn: HTMLButtonElement;
} | null = null;

/**
 * Sets up the user dialog for account management.
 */
function setupUserDialog() {
	const userDialog = getRequiredElement<HTMLDialogElement>("userDialog");
	const accountUsername = getRequiredElement("accountUsername");
	const logoutBtn = getRequiredElement<HTMLButtonElement>("logoutBtn");
	const deleteAccountBtn =
		getRequiredElement<HTMLButtonElement>("deleteAccountBtn");
	const clearAllEventsBtn =
		getRequiredElement<HTMLButtonElement>("clearAllEventsBtn");

	// Cache elements for reuse
	userDialogElements = {
		dialog: userDialog,
		accountUsername,
		logoutBtn,
		deleteAccountBtn,
		clearAllEventsBtn,
	};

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
	if (!userDialogElements) return;

	const user = $currentUser.get();
	userDialogElements.accountUsername.textContent = user.username;
	userDialogElements.clearAllEventsBtn.disabled =
		$localEntries.get().length === 0;

	userDialogElements.dialog.showModal();
}
/**
 * Handles the account deletion process.
 */
async function handleDeleteAccount() {
	try {
		UI.emit("statusUpdate", { message: "Deleting account..." });
		await API.deleteAccount();
		UI.emit("statusUpdate", { message: "Account deleted successfully" });
		clearClientSessionState();
		API.clearUserCache();
	} catch (error: any) {
		console.error("Account deletion failed:", error);
		UI.emit("statusUpdate", {
			message: error?.message || "Failed to delete account",
			isError: true,
		});
	}
}

/**
 * Fetches and updates the calendar URL display in the dialog.
 */
async function updateCalendarUrlDisplay(isRegeneration = false) {
	const urlInput = getRequiredElement<HTMLInputElement>("calendarUrlInput");
	const copyBtn = getRequiredElement<HTMLButtonElement>("copyCalendarUrlBtn");
	const regenBtn = getRequiredElement<HTMLButtonElement>("regenerateTokenBtn");

	urlInput.value = "";
	urlInput.placeholder = isRegeneration ? "Regenerating..." : "Loading URL...";
	copyBtn.disabled = true;
	regenBtn.disabled = true;

	try {
		const calendarUrl = isRegeneration
			? await API.regenerateCalendarToken()
			: await API.getCalendarUrl();

		urlInput.value = calendarUrl;
		urlInput.placeholder = "Failed to load URL";
		copyBtn.disabled = false;
		regenBtn.disabled = false;
		copyBtn.textContent = "📋";
		if (isRegeneration) {
			UI.emit("statusUpdate", { message: "Calendar URL regenerated" });
		}
	} catch (error: any) {
		console.error("Calendar URL operation failed:", error);
		urlInput.placeholder = "Error processing URL";
		regenBtn.disabled = false;
	}
}

/**
 * Shows the calendar subscription dialog and fetches the user's calendar URL.
 */
async function showCalendarDialog() {
	const dialog = getRequiredElement<HTMLDialogElement>("calendarDialog");
	const urlInput = getRequiredElement<HTMLInputElement>("calendarUrlInput");
	const copyBtn = getRequiredElement<HTMLButtonElement>("copyCalendarUrlBtn");
	const regenBtn = getRequiredElement<HTMLButtonElement>("regenerateTokenBtn");
	const closeBtn = getRequiredElement<HTMLButtonElement>(
		"closeCalendarDialogBtn",
	);

	const isDarkMode = document.documentElement.classList.contains("dark");
	dialog.classList.toggle("dark", isDarkMode);
	dialog.showModal();

	updateCalendarUrlDisplay();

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
					UI.emit("statusUpdate", {
						message: "Failed to copy URL",
						isError: true,
					});
				});
		}
	};

	regenBtn.onclick = async () => {
		if (
			confirm("Regenerating the URL will invalidate the old one. Continue?")
		) {
			updateCalendarUrlDisplay(true);
		}
	};

	closeBtn.onclick = () => dialog.close();
	dialog.onclick = (e) => {
		if (e.target === dialog) dialog.close();
	};
}

/**
 * Sets up form-related event handlers.
 */
function setupFormHandlers() {
	const linkInput = document.getElementById(
		"linkInput",
	) as HTMLInputElement | null;
	if (linkInput) {
		linkInput.addEventListener("input", handleInputValidation);
		linkInput.addEventListener("paste", async (event: ClipboardEvent) => {
			await handleDirectPasteImage(event, handlePhotoUpload);
		});
		handleInputValidation();
		linkInput.focus();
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
		uploadPhotoButton.addEventListener("click", () => photoInput.click());

		photoInput.addEventListener("change", (event) => {
			const files = (event.target as HTMLInputElement).files;
			if (files && files.length > 0) {
				handlePhotoUpload(files[0]);
				photoInput.value = "";
			}
		});
	}
}

/**
 * Sets up image preloading on hover.
 */
function setupImagePreloading() {
	document.addEventListener("mouseover", (e: MouseEvent) => {
		const target = e.target as HTMLElement;
		const previewBtn = target.closest(".preview-btn, .photo-link-text");
		if (previewBtn) {
			const listItem = previewBtn.closest("li[data-image-url]") as HTMLElement;
			const imageUrl = listItem?.dataset.imageUrl;
			if (imageUrl && !previewBtn.hasAttribute("data-preloaded")) {
				const img = new Image();
				img.src = getImageProxyUrl(imageUrl);
				previewBtn.setAttribute("data-preloaded", "true");
			}
		}
	});
}

/**
 * Sets up miscellaneous global event handlers.
 */
function setupGlobalEventHandlers() {
	const signInPromptBtn = document.getElementById(
		"signInPromptBtn",
	) as HTMLButtonElement | null;
	if (signInPromptBtn) {
		signInPromptBtn.addEventListener("click", () => {
			const userButton = document.getElementById("userButton");
			userButton?.click();
		});
	}

	const calendarButton = document.getElementById(
		"calendarButton",
	) as HTMLButtonElement | null;
	if (calendarButton) {
		calendarButton.addEventListener("click", showCalendarDialog);
	}
}

document.addEventListener("DOMContentLoaded", () => {
	ThemeManager.init();
	UI.updateFavicon();
	UI.initEventDelegation();

	// Seed API from State (already loaded from storage)
	const localUser = $currentUser.get();
	if (localUser.isAuthenticated) {
		API.setUser(localUser as any);
	}

	// Render cached entries immediately to avoid empty list on first paint
	// This now automatically hydrates icons for the list
	UI.renderList($localEntries.get());

	// Hydrate the rest of the static UI icons (header, forms, etc.)
	initIcons();

	initializeAppAuth().catch((error) => {
		console.error("Critical error during app initialization:", error);
		clearClientSessionState();
		UI.emit("statusUpdate", {
			message: "App failed to initialize properly.",
			isError: true,
		});
	});

	$currentUser.subscribe((user) => {
		const userButton = document.getElementById(
			"userButton",
		) as HTMLButtonElement | null;
		if (!userButton) return;

		userButton.classList.toggle("hidden", !user.isAuthenticated);
		userButton.classList.toggle("authenticated-user", user.isAuthenticated);

		if (user.isAuthenticated) {
			userButton.innerHTML = user.username.charAt(0).toUpperCase();
			userButton.title = `Signed in as ${user.username}`;

			// Focus the input when user becomes authenticated
			const linkInput = document.getElementById(
				"linkInput",
			) as HTMLInputElement | null;
			if (linkInput) {
				setTimeout(() => linkInput.focus(), 0);
			}
		}
	});

	setupFormHandlers();
	setupImagePreloading();
	setupGlobalEventHandlers();
	setupAuthDialog();
	setupDialog("infoDialog", "titleInfoButton");
	setupImageDialog();
	setupUserDialog();
});
