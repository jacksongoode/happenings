import type { LinkEntry } from "../../../common/types";
import { API } from "../api";
import { API_CONFIG, IMAGE_CONFIG } from "../constants";
import {
	compressImage,
	formatFileSize,
	getOptimalFormat,
} from "../image-compress";
import { $localEntries, setLocalEntries } from "../state";
import { UI } from "./index";

/**
 * Handles the photo upload process, from selection to analysis.
 * @param file The image file to upload.
 */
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

	const tempId = `temp-photo-${Date.now()}`;
	const tempImageUrl = URL.createObjectURL(file);
	const loadingEntry: LinkEntry = {
		id: tempId,
		url: tempImageUrl, // Use blob URL as temporary ID/URL until server responds
		details: null,
		tempPreviewUrl: tempImageUrl,
	};

	// Manually recreate optimistic update since we can't easily export it without circular deps right now
	setLocalEntries([loadingEntry, ...$localEntries.get()]);
	UI.emit("statusUpdate", { message: "Compressing photo..." });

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
		const { blob, originalSize, compressedSize } = await compressImage(file, {
			maxWidth: IMAGE_CONFIG.COMPRESSION.MAX_WIDTH,
			maxHeight: IMAGE_CONFIG.COMPRESSION.MAX_HEIGHT,
			quality: IMAGE_CONFIG.COMPRESSION.QUALITY,
			targetFormat,
		});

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
		const finalEntry = await Promise.race([
			API.analyzePhotoByKey(r2Key, file.name),
			timeoutPromise,
		]);

		if (!finalEntry?.id) {
			throw new Error("Could not parse event details from photo");
		}

		setLocalEntries(
			$localEntries
				.get()
				.map((entry) => (entry.id === tempId ? finalEntry : entry)),
		);
		UI.emit("statusUpdate", { message: "Photo added successfully" });
	} catch (error: any) {
		setLocalEntries($localEntries.get().filter((entry) => entry.id !== tempId));
		console.error("Optimistic update failed:", error);
		UI.emit("statusUpdate", {
			message: `Failed to add photo: ${error?.message || "Unknown error"}`,
			isError: true,
		});
	} finally {
		URL.revokeObjectURL(tempImageUrl);
	}
}

/**
 * Handles pasting text from the clipboard into the input field.
 */
