/**
 * Client-side image compression utility using browser Canvas API
 * Compresses images before upload to reduce bandwidth and storage
 */

export interface CompressionOptions {
	maxWidth?: number;
	maxHeight?: number;
	quality?: number; // 0.0 to 1.0
	targetFormat?: "image/jpeg" | "image/webp" | "image/png";
}

const DEFAULT_OPTIONS: Required<CompressionOptions> = {
	maxWidth: 1920,
	maxHeight: 1920,
	quality: 0.85,
	targetFormat: "image/jpeg",
};

export async function compressImage(
	file: File,
	options: CompressionOptions = {},
): Promise<{ blob: Blob; originalSize: number; compressedSize: number }> {
	const opts = { ...DEFAULT_OPTIONS, ...options };
	const originalSize = file.size;

	return new Promise((resolve, reject) => {
		const img = new Image();
		const objectUrl = URL.createObjectURL(file);

		img.onload = () => {
			URL.revokeObjectURL(objectUrl);

			try {
				// Resize while preserving aspect ratio
				let { width, height } = img;
				const aspectRatio = width / height;

				if (width > opts.maxWidth) {
					width = opts.maxWidth;
					height = width / aspectRatio;
				}

				if (height > opts.maxHeight) {
					height = opts.maxHeight;
					width = height * aspectRatio;
				}

				const canvas = document.createElement("canvas");
				canvas.width = width;
				canvas.height = height;

				const ctx = canvas.getContext("2d");
				if (!ctx) {
					reject(new Error("Failed to get canvas context"));
					return;
				}

				ctx.imageSmoothingEnabled = true;
				ctx.imageSmoothingQuality = "high";
				ctx.drawImage(img, 0, 0, width, height);

				canvas.toBlob(
					(blob) => {
						if (!blob) {
							reject(new Error("Failed to compress image"));
							return;
						}

						const compressedSize = blob.size;

						// Only use compressed version if it's actually smaller
						if (compressedSize < originalSize) {
							resolve({ blob, originalSize, compressedSize });
						} else {
							resolve({
								blob: file,
								originalSize,
								compressedSize: originalSize,
							});
						}
					},
					opts.targetFormat,
					opts.quality,
				);
			} catch (error) {
				reject(error);
			}
		};

		img.onerror = () => {
			URL.revokeObjectURL(objectUrl);
			reject(new Error("Failed to load image"));
		};

		img.src = objectUrl;
	});
}

/**
 * Picks the best compression format for the file type.
 */
export function getOptimalFormat(
	file: File,
): "image/jpeg" | "image/webp" | "image/png" {
	const supportsWebP =
		document
			.createElement("canvas")
			.toDataURL("image/webp")
			.indexOf("data:image/webp") === 0;

	// Use WebP when available (smaller files); PNG keeps transparency
	if (supportsWebP && !file.type.includes("webp")) {
		return "image/webp";
	}
	if (file.type === "image/png") {
		return "image/png";
	}
	return "image/jpeg";
}

export function formatFileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
