import type { LinkEntry } from "../../common/types";
import { API } from "./api";
import { API_CONFIG } from "./constants";
/**
 * Fetches initial data from the API and populates the local state.
 */
import {
	$currentUser,
	$localEntries,
	mergeInitialEntries,
	setLocalEntries,
} from "./state";
import ThemeManager from "./theme";
import { Icon } from "./ui/templates";
import { UI } from "./ui/index";
import {
	compareUrls,
	getImageProxyUrl,
	handleDirectPasteImage,
	isValidUrl,
	normalizeEventUrl,
	getRequiredElement,
} from "./utils";
import {
	initializeAppAuth,
	setupAuthDialog,
	setupUserDialog,
	clearClientSessionState,
} from "./ui/auth";
import { showCalendarDialog } from "./ui/calendar";
import { handlePhotoUpload } from "./ui/upload";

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

/**
 * Initializes the application's authentication state on startup.
 */

/**
 * Clears the client-side session state (user and entries).
 */
/**
 * Handles the authentication form submission (Login or Register).
 */

/**
 * Initializes and wires up the emoji picker password field.
 */

/**
 * Sets up the authentication dialog, including form submission and UI toggling.
 */

/**
 * Handles the user logout process.
 */

/**
 * Sets up the image preview dialog.
 */
function setupImageDialog() {
	const imageDialog = document.querySelector(
		".image-dialog",
	) as HTMLDialogElement | null;
	if (!imageDialog) return;

	const closeBtn = imageDialog.querySelector(".image-dialog-close");
	closeBtn?.addEventListener("click", (e: Event) => {
		e.stopPropagation();
		UI.closeImageDialog();
	});

	imageDialog.addEventListener("click", (e: MouseEvent) => {
		if (!(e.target as Element).closest("img")) UI.closeImageDialog();
	});

	imageDialog.addEventListener("cancel", () => UI.closeImageDialog());
}

/**
 * Cached user dialog elements
 */

/**
 * Sets up the user dialog for account management.
 */

/**
 * Shows the user dialog with current user information.
 */
/**
 * Handles the account deletion process.
 */

/**
 * Fetches and updates the calendar URL display in the dialog.
 */

/**
 * Shows the calendar subscription dialog and fetches the user's calendar URL.
 */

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
		pasteButton.addEventListener("click", async () => {
			try {
				if (navigator.clipboard?.readText) {
					const text = await navigator.clipboard.readText();
					if (text && linkInput) {
						linkInput.value = text;
						if (linkForm) linkForm.requestSubmit();
					}
				}
			} catch (error) {
				console.error("Paste failed:", error);
			}
		});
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

if (typeof document !== "undefined") {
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
		UI.renderList($localEntries.get());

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
			} else {
				userButton.innerHTML = Icon("log-in", 20);
				userButton.title = "Sign In";
			}
		});

		setupFormHandlers();
		setupImagePreloading();
		setupGlobalEventHandlers();
		setupAuthDialog();
		setupDialog("infoDialog", "titleInfoButton");
		setupImageDialog();

		setupUserDialog(async () => {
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
		});

		// Listen for global unauthorized events to trigger logout
		window.addEventListener("happenings:unauthorized", () => {
			clearClientSessionState();
			API.clearUserCache();
			UI.emit("statusUpdate", {
				message: "Your session has expired. Please log in again.",
				isError: true,
			});
			const userButton = document.getElementById("userButton");
			userButton?.click(); // Auto-open the login dialog
		});
	});
}
