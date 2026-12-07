import type { LinkEntry } from "../../common/types";
import { icsEvents } from "../../common/utils/ics";
import { subscriptionUrl } from "../../common/utils/url";
import { API, type Subscription } from "./api";
import { API_CONFIG } from "./constants";
/**
 * Fetches initial data from the API and populates the local state.
 */
import {
	$currentUser,
	$localEntries,
	mergeInitialEntries,
	replaceEntry,
	setLocalEntries,
} from "./state";
import ThemeManager from "./theme";
import { UI } from "./ui/index";
import { performOptimisticListUpdate } from "./optimistic";
import {
	compareUrls,
	getImageProxyUrl,
	isValidUrl,
	normalizeEventUrl,
	getRequiredElement,
} from "./utils";
import { handlePhotoUpload } from "./ui/upload";
import { injectDialogs } from "./ui/dialogs";

let subscriptions: Subscription[] = [];
let polls = 0;
let poll: ReturnType<typeof setTimeout> | undefined;

/** Subscriptions awaiting their first check spin the badge and are polled (for up to a minute). */
const setSubscriptions = (subs: Subscription[]) => {
	subscriptions = subs;
	const count = subs.reduce((n, s) => n + s.event_count, 0);
	const polling = subs.some((s) => !s.last_run_at) && polls++ < 30;
	const badge = getRequiredElement("subscriptionsBadge");
	clearTimeout(poll);
	if (polling) {
		// Replacing a running spinner restarts its rotation.
		if (!badge.firstElementChild)
			badge.innerHTML = `<span class="block size-2 my-1 rounded-full border-[1.5px] border-current border-t-transparent animate-spin"></span>`;
		poll = setTimeout(() => refreshSubscriptions().catch(console.error), 2000);
	} else badge.textContent = String(count);
	badge.classList.toggle("hidden", !count && !polling);
};

/** Reports each first check that ended; a failed one removes the subscription. */
const refreshSubscriptions = async () => {
	const subs = await API.getSubscriptions();
	const ended = subscriptions.filter(
		(s) =>
			!s.last_run_at && subs.find((n) => n.id === s.id)?.last_run_at !== null,
	);
	setSubscriptions(subs);
	for (const old of ended) {
		const sub = subs.find((s) => s.id === old.id);
		const n = sub?.event_count ?? 0;
		UI.emit(
			"statusUpdate",
			sub
				? {
						message: `Subscribed to ${sub.label}, ${n} upcoming ${n === 1 ? "event" : "events"}`,
					}
				: { message: `Could not read ${old.url}`, isError: true },
		);
	}
	if (ended.length) await initializeData();
};

export const initializeData = async () => {
	refreshSubscriptions().catch(console.error);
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
 */
/**
 * Enables the submit button once there is something to analyze (URL or text).
 */
function handleInputValidation() {
	const input = document.getElementById(
		"linkInput",
	) as HTMLTextAreaElement | null;
	const submitBtn = document.querySelector(
		'form button[type="submit"]',
	) as HTMLButtonElement | null;
	if (!input || !submitBtn) return;

	submitBtn.disabled = !input.value.trim();
}
/**
 * Handles submission of the input form: a URL is fetched, anything else is
 * analyzed as pasted text.
 */
async function handleSubmit(e: Event) {
	e.preventDefault();
	const input = getRequiredElement<HTMLTextAreaElement>("linkInput");
	const value = input.value.trim();
	if (!value) return;

	const isUrl = isValidUrl(value);
	if (subscriptionUrl(value)) return handleSubscribe(value);
	const normalizedUrl = isUrl ? normalizeEventUrl(value) : "";
	if (isUrl && !normalizedUrl) {
		return UI.emit("statusUpdate", {
			message: "Could not process this URL",
			isError: true,
		});
	}

	const exists =
		isUrl &&
		$localEntries.get().some((entry) => compareUrls(entry.url, normalizedUrl));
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
			return await Promise.race([
				API.addLink(isUrl ? { url: normalizedUrl } : { text: value }),
				timeoutPromise,
			]);
		},
		(response, optimisticEntry) => {
			const finalEntry = response;
			if (finalEntry?.id) {
				// Re-pasted text resolves to an entry already in the list.
				setLocalEntries(
					$localEntries.get().filter((entry) => entry.id !== finalEntry.id),
				);
				replaceEntry(optimisticEntry.id, finalEntry);
			}
		},
		"Event added successfully",
		"Failed to add event",
	);
}

/** A pasted subscribable page subscribes to it; its recent events are added in the background. */
async function handleSubscribe(url: string) {
	UI.clearInput();
	handleInputValidation();
	UI.emit("statusUpdate", { message: "Subscribing..." });
	try {
		await API.subscribe(url);
		polls = 0;
		await refreshSubscriptions();
	} catch (error: any) {
		UI.emit("statusUpdate", { message: error.message, isError: true });
	}
}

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
 * Sets up form-related event handlers.
 */
function setupFormHandlers() {
	const linkInput = document.getElementById(
		"linkInput",
	) as HTMLTextAreaElement | null;
	if (linkInput) {
		linkInput.addEventListener("input", handleInputValidation);
		// Enter submits; Shift+Enter breaks a line in pasted/typed text.
		linkInput.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				linkInput.form?.requestSubmit();
			}
		});
		// Paste anywhere adds the image or link; other fields and a non-empty linkInput paste normally.
		document.addEventListener("paste", (event: ClipboardEvent) => {
			const image = Array.from(event.clipboardData?.items ?? [])
				.find((item) => item.kind === "file" && item.type.startsWith("image/"))
				?.getAsFile();
			if (image) {
				event.preventDefault();
				return handlePhotoUpload(image);
			}
			const target = event.target as HTMLElement;
			const editable =
				target.isContentEditable || target.matches("input, textarea");
			if (editable && (target !== linkInput || linkInput.value)) return;
			const text = event.clipboardData?.getData("text").trim();
			if (!text) return;
			event.preventDefault();
			linkInput.value = text;
			linkInput.form?.requestSubmit();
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

		photoInput.addEventListener("change", async (event) => {
			const files = (event.target as HTMLInputElement).files;
			if (files && files.length > 0) {
				const file = files[0];
				photoInput.value = "";
				if (file.type.startsWith("image/")) return handlePhotoUpload(file);
				// A calendar file: each of its events is added like pasted text.
				for (const vevent of icsEvents(await file.text())) {
					linkInput!.value = vevent;
					linkForm?.requestSubmit();
				}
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
		calendarButton.addEventListener("click", () => {
			import("./ui/calendar").then(({ showCalendarDialog }) =>
				showCalendarDialog(),
			);
		});
	}

	getRequiredElement("subscriptionsButton").addEventListener("click", () =>
		import("./ui/subscriptions").then(({ showSubscriptionsDialog }) =>
			showSubscriptionsDialog(subscriptions, setSubscriptions),
		),
	);
}

if (typeof document !== "undefined") {
	document.addEventListener("DOMContentLoaded", () => {
		injectDialogs();

		ThemeManager.init();
		UI.updateFavicon();
		// Day dates pin just below the sticky header, which grows with the input.
		const header = document.querySelector<HTMLElement>(".sticky-header");
		if (header)
			new ResizeObserver(() =>
				document.documentElement.style.setProperty(
					"--header-h",
					`${header.offsetHeight}px`,
				),
			).observe(header);
		UI.initEventDelegation();

		// Render cached entries immediately to avoid empty list on first paint
		UI.renderList($localEntries.get());
		// Fetch fresh data without waiting on the lazy auth chunk
		if ($currentUser.get().isAuthenticated) initializeData();
		// App-shell cache (deployed only, so dev never serves a stale build); check
		// for a new deploy on every load since browsers throttle their own checks
		if (location.protocol === "https:")
			navigator.serviceWorker
				?.register("/sw.js")
				.then((r) => r.update())
				.catch(console.error);

		// Lazy load auth logic
		import("./ui/auth").then(
			({
				initializeAppAuth,
				setupAuthDialog,
				setupUserDialog,
				clearClientSessionState,
			}) => {
				initializeAppAuth().catch((error) => {
					console.error("Critical error during app initialization:", error);
					clearClientSessionState();
					UI.emit("statusUpdate", {
						message: "App failed to initialize properly.",
						isError: true,
					});
				});

				setupAuthDialog();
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
					if (!$currentUser.get().isAuthenticated) return;
					clearClientSessionState();
					UI.emit("statusUpdate", {
						message: "Session expired",
						isError: true,
					});
					document.getElementById("userButton")?.click();
				});
			},
		);

		setupFormHandlers();
		setupImagePreloading();
		setupGlobalEventHandlers();
		setupDialog("infoDialog", "titleInfoButton");
		setupImageDialog();
	});
}
