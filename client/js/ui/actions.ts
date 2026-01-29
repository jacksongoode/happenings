import { EVENT_CONSTANTS, FIELD_FALLBACKS } from "../../../common/constants";
import type { EntryDetails } from "../../../common/types";
import { API } from "../api";
import { $localEntries, setLocalEntries } from "../state";
import { getImageProxyUrl } from "../utils";

export const handleEditMode = (listItem: HTMLElement, url: string, UI: any) => {
	const editBtn = listItem.querySelector(
		".edit-mode-btn",
	) as HTMLButtonElement | null;
	if (!editBtn) return;
	const isEditing = listItem.classList.contains("editing");

	if (!isEditing) {
		listItem.classList.add("editing");
		editBtn.textContent = "Save";

		const fields: Record<string, string> = {};
		listItem.querySelectorAll(".editable").forEach((field) => {
			const fieldElement = field as HTMLElement;
			if (!fieldElement.dataset.field) return;
			fields[fieldElement.dataset.field] = fieldElement.textContent || "";
			const input = document.createElement("textarea");
			input.value = fieldElement.textContent || "";
			input.dataset.field = fieldElement.dataset.field;

			const styles = window.getComputedStyle(fieldElement);
			input.className = "edit-input";
			input.style.cssText = `
				height: ${styles.height || "auto"};
				width: 100%;
				font-size: inherit;
				font-family: inherit;
				line-height: inherit;
				padding: 0;
				margin: 0;
				border: none;
				outline: none;
				vertical-align: baseline;
				box-sizing: border-box;
				background: transparent;
				color: inherit;
				resize: none;
				overflow: hidden;
			`;

			const isSingleLine = ["title", "date", "time", "price"].includes(
				fieldElement.dataset.field,
			);
			if (isSingleLine) {
				input.rows = 1;
				input.style.whiteSpace = "nowrap";
				input.addEventListener("keydown", (e) => {
					if (e.key === "Enter") e.preventDefault();
				});
			}

			if (fieldElement.dataset.field === "description") {
				input.style.overflowY = "auto";
				input.style.whiteSpace = "normal";
				input.style.height = styles.height;
			}

			fieldElement.replaceWith(input);
		});

		listItem.dataset.originals = JSON.stringify(fields);
		const cancel = document.createElement("button");
		cancel.className = "cancel-edit";
		cancel.textContent = "Cancel";
		editBtn.after(cancel);
	} else {
		const updates: Record<string, string> = {};
		listItem.querySelectorAll(".edit-input").forEach((input) => {
			const inputElement = input as HTMLTextAreaElement;
			const field = inputElement.dataset.field;
			if (field) {
				const val = inputElement.value.trim() || FIELD_FALLBACKS[field] || "";
				updates[field] = val;
			}
		});

		const entryToUpdate = $localEntries
			.get()
			.find((entry) => entry.url === url);
		if (!entryToUpdate?.id) {
			UI.emit("statusUpdate", {
				message: "Failed to save: Event ID missing",
				isError: true,
			});
			return;
		}
		const entryId = entryToUpdate.id;

		editBtn.disabled = true;
		const cancelButton = listItem.querySelector(
			".cancel-edit",
		) as HTMLButtonElement | null;
		if (cancelButton) cancelButton.disabled = true;

		const currentEntries = $localEntries.get();
		const optimisticEntry = {
			...entryToUpdate,
			details: { ...entryToUpdate.details, ...updates },
		};

		setLocalEntries(
			currentEntries.map((entry) =>
				entry.id === entryId ? optimisticEntry : entry,
			),
		);

		restoreFields(listItem, true);
		editBtn.disabled = false;
		if (cancelButton) cancelButton.disabled = false;

		API.update(entryId, updates as Partial<EntryDetails>)
			.then(() => {
				UI.emit("statusUpdate", { message: "Changes saved" });
				UI.refreshList();
			})
			.catch((error) => {
				console.error("Update error:", error);
				UI.emit("statusUpdate", {
					message: "Failed to save changes",
					isError: true,
				});
				setLocalEntries(currentEntries);
			});
	}
};

export const restoreFields = (item: HTMLElement, keepValues = false) => {
	try {
		if (!keepValues && item.dataset.originals) {
			const originals = JSON.parse(item.dataset.originals);
			item.querySelectorAll(".edit-input").forEach((input) => {
				const inputElement = input as HTMLTextAreaElement;
				const field = document.createElement("span");
				field.className = "editable";
				if (inputElement.dataset.field) {
					field.dataset.field = inputElement.dataset.field;
					field.textContent = originals[inputElement.dataset.field] || "";
				}
				inputElement.replaceWith(field);
			});
		} else {
			item.querySelectorAll(".edit-input").forEach((input) => {
				const inputElement = input as HTMLTextAreaElement;
				const field = document.createElement("span");
				field.className = "editable";
				if (inputElement.dataset.field) {
					field.dataset.field = inputElement.dataset.field;
					field.textContent = inputElement.value;
				}
				inputElement.replaceWith(field);
			});
		}

		const editBtn = item.querySelector(".edit-mode-btn");
		if (editBtn) editBtn.textContent = "Edit";
		item.classList.remove("editing");
		item.querySelector(".cancel-edit")?.remove();
		delete item.dataset.originals;
	} catch (e) {
		console.error("Error restoring fields:", e);
	}
};

export const showImagePreview = (
	imageUrl: string,
	title: string | undefined,
	imagePopover: HTMLElement | null,
	imageDialogImg: HTMLImageElement | null,
	eventPopover: HTMLElement | null = null,
) => {
	if (!imagePopover || !imageDialogImg) return;

	// Sync dark mode class for the top-layer popover
	const isDarkMode = document.documentElement.classList.contains("dark");
	imagePopover.classList.toggle("dark", isDarkMode);

	imageDialogImg.alt = title || "Event preview";
	const src = imageUrl ? getImageProxyUrl(imageUrl) : "";
	imagePopover.classList.add("loading");
	imageDialogImg.onload = () => imagePopover.classList.remove("loading");
	imageDialogImg.onerror = () => {
		imagePopover.classList.remove("loading");
		imageDialogImg.alt = "Failed to load image";
	};
	imageDialogImg.src = src;

	// Stack handling: move image popover inside event popover if modal is open
	if (eventPopover && (eventPopover as any).open) {
		if (!eventPopover.contains(imagePopover)) {
			eventPopover.appendChild(imagePopover);
		}
	} else if (
		document.body.contains(imagePopover) &&
		imagePopover.parentElement !== document.body
	) {
		document.body.appendChild(imagePopover);
	}

	(imagePopover as any).showPopover();
};
