import type { LinkEntry } from "../../../common/types";
import { API } from "../api";
import { API_CONFIG, IMAGE_CONFIG } from "../constants";
import { compressImage, createPreview } from "../image-compress";
import { formatFileSize } from "../utils";
import { $localEntries, setLocalEntries } from "../state";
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

	const tempId = `temp-photo-${Date.now()}`;
	// Placeholder = quick ≤96px thumbnail (no full-res decode, the Safari reload
	// trigger). Generated first so the card renders once with the real image.
	const previewDataUrl = await createPreview(file);
	const loadingEntry: LinkEntry = {
		id: tempId,
		url: "", // Inert while loading; replaced by the server entry on success
		details: null,
		tempPreviewUrl: previewDataUrl,
	};

	// Manual optimistic update (can't export this without circular deps).
	setLocalEntries([loadingEntry, ...$localEntries.get()]);

	try {
		UI.emit("statusUpdate", { message: "Compressing photo..." });
		const { blob, originalSize, compressedSize } = await compressImage(file, {
			maxWidth: IMAGE_CONFIG.COMPRESSION.MAX_WIDTH,
			maxHeight: IMAGE_CONFIG.COMPRESSION.MAX_HEIGHT,
			quality: IMAGE_CONFIG.COMPRESSION.QUALITY,
		});

		if (compressedSize < originalSize) {
			UI.emit("statusUpdate", {
				message: `Compressed ${formatFileSize(originalSize)} → ${formatFileSize(compressedSize)} (${((1 - compressedSize / originalSize) * 100).toFixed(0)}% smaller)`,
			});
		}

		UI.emit("statusUpdate", { message: "Uploading photo..." });
		const r2Key = (await API.uploadPhoto(blob, file.name)).key;

		UI.emit("statusUpdate", { message: "Analyzing photo..." });
		const finalEntry = await Promise.race([
			API.analyzePhotoByKey(r2Key, file.name),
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

		setLocalEntries(
			$localEntries.get().map((entry) => (entry.id === tempId ? finalEntry : entry)),
		);
		UI.emit("statusUpdate", { message: "Photo added successfully" });
	} catch (error: any) {
		setLocalEntries($localEntries.get().filter((entry) => entry.id !== tempId));
		console.error("Optimistic update failed:", error);
		UI.emit("statusUpdate", {
			message: `Failed to add photo: ${error?.message || "Unknown error"}`,
			isError: true,
		});
		UI.refreshList();
	}
}
