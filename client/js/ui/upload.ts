import type { LinkEntry } from "../../../common/types";
import { API } from "../api";
import { API_CONFIG, IMAGE_CONFIG } from "../constants";
import { compressImage, extractPalette } from "../image-compress";
import { performOptimisticListUpdate } from "../optimistic";
import { formatFileSize } from "../utils";
import { $localEntries, replaceEntry, setLocalEntries } from "../state";
import { UI } from "./index";

export async function handlePhotoUpload(file: File) {
	if (!file) {
		return UI.emit("statusUpdate", {
			message: "No photo selected",
			isError: true,
		});
	}

	UI.clearInput();
	const inputEl = document.getElementById("linkInput");
	if (inputEl) inputEl.dispatchEvent(new Event("input"));

	const maxBytes = IMAGE_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024;
	if (file.size > maxBytes) {
		return UI.emit("statusUpdate", {
			message: `Original photo too large (${(file.size / 1024 / 1024).toFixed(2)}MB). Max ${IMAGE_CONFIG.MAX_FILE_SIZE_MB}MB allowed.`,
			isError: true,
		});
	}

	// Tiny ≤16px decode first — its colors are the card's permanent favicon.
	const palette = await extractPalette(file);

	await performOptimisticListUpdate(
		() => {
			const loadingEntry: LinkEntry = {
				id: `temp-photo-${Date.now()}`,
				url: "",
				details: null,
				tempPalette: palette,
			};
			setLocalEntries([loadingEntry, ...$localEntries.get()]);
			UI.emit("entryAdded", loadingEntry.id);
			return loadingEntry;
		},
		async () => {
			UI.emit("statusUpdate", { message: "Compressing photo", pending: true });
			const { blob, originalSize, compressedSize } = await compressImage(file, {
				maxWidth: IMAGE_CONFIG.COMPRESSION.MAX_WIDTH,
				maxHeight: IMAGE_CONFIG.COMPRESSION.MAX_HEIGHT,
				quality: IMAGE_CONFIG.COMPRESSION.QUALITY,
			});

			if (compressedSize < originalSize) {
				UI.emit("statusUpdate", {
					message: `Compressed ${formatFileSize(originalSize)} → ${formatFileSize(compressedSize)} (${((1 - compressedSize / originalSize) * 100).toFixed(0)}% smaller)`,
					pending: true,
				});
			}

			UI.emit("statusUpdate", { message: "Uploading photo", pending: true });
			const r2Key = (await API.uploadPhoto(blob, file.name)).key;

			UI.emit("statusUpdate", { message: "Analyzing photo", pending: true });
			const finalEntry = await Promise.race([
				API.analyzePhotoByKey(r2Key, file.name, palette),
				new Promise<never>((_, reject) =>
					setTimeout(
						() => reject(new Error("Photo analysis timed out")),
						API_CONFIG.TIMEOUTS.PHOTO_ANALYSIS,
					),
				),
			]);

			if (!finalEntry?.id) {
				throw new Error("Could not parse event details from photo");
			}
			return finalEntry;
		},
		(response, optimisticData) => {
			if (!response?.id) return;
			replaceEntry(optimisticData.id, response);
			UI.emit("entryAdded", response.id);
		},
		"Photo added successfully",
		"Failed to add photo",
	);
}
