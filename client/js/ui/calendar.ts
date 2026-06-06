import { API } from "../api";
import { UI } from "./index";
import { getRequiredElement } from "../utils";

/**
 * Fetches and updates the calendar URL display in the dialog.
 */
export async function updateCalendarUrlDisplay(isRegeneration = false) {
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
export async function showCalendarDialog() {
	const dialog = getRequiredElement<HTMLDialogElement>("calendarDialog");
	const urlInput = getRequiredElement<HTMLInputElement>("calendarUrlInput");
	const copyBtn = getRequiredElement<HTMLButtonElement>("copyCalendarUrlBtn");
	const subscribeBtn = getRequiredElement<HTMLButtonElement>(
		"openInCalendarAppBtn",
	);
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

	subscribeBtn.onclick = () => {
		if (!urlInput.value) return;
		try {
			const icalUrl = new URL(urlInput.value);
			icalUrl.protocol = "webcal:";
			window.location.assign(icalUrl.toString());
		} catch (error) {
			console.error("Failed to open in calendar app:", error);
			UI.emit("statusUpdate", {
				message: "Failed to open in calendar app",
				isError: true,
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
