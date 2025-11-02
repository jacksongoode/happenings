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

/**
 * Compresses an image file using Canvas API
 * @param file - The image file to compress
 * @param options - Compression options
 * @returns Promise resolving to compressed Blob and metadata
 */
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
				// Calculate new dimensions while preserving aspect ratio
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

				// Create canvas and draw resized image
				const canvas = document.createElement("canvas");
				canvas.width = width;
				canvas.height = height;

				const ctx = canvas.getContext("2d");
				if (!ctx) {
					reject(new Error("Failed to get canvas context"));
					return;
				}

				// Use high-quality image smoothing
				ctx.imageSmoothingEnabled = true;
				ctx.imageSmoothingQuality = "high";
				ctx.drawImage(img, 0, 0, width, height);

				// Convert to blob with compression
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
							// Original is smaller, use it instead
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
 * Gets optimal compression format based on file type
 * @param file - The image file
 * @returns Optimal format for compression
 */
export function getOptimalFormat(
	file: File,
): "image/jpeg" | "image/webp" | "image/png" {
	// WebP support check
	const supportsWebP =
		document
			.createElement("canvas")
			.toDataURL("image/webp")
			.indexOf("data:image/webp") === 0;

	// Use WebP if supported and not already WebP
	if (supportsWebP && !file.type.includes("webp")) {
		return "image/webp";
	}

	// PNG for transparency (though we lose it with JPEG)
	if (file.type === "image/png") {
		return "image/png";
	}

	// Default to JPEG for photos
	return "image/jpeg";
}

/**
 * Formats file size for display
 * @param bytes - Size in bytes
 * @returns Formatted string (e.g., "2.5 MB")
 */
export function formatFileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
