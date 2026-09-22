/**
 * Image compression that never decodes at full resolution (the mobile-Safari
 * tab-reload trigger for big camera photos): createImageBitmap at target size,
 * <img> fallback, plus extractPalette for the photo's favicon orb.
 */

export interface CompressionOptions {
	maxWidth?: number;
	maxHeight?: number;
	quality?: number; // 0.0 to 1.0
	targetFormat?: "image/jpeg" | "image/webp" | "image/png";
}

export interface CompressionResult {
	blob: Blob;
	originalSize: number;
	compressedSize: number;
}

/** A decoded image we can paint from at a target size. */
interface Source {
	width: number;
	height: number;
	draw: (ctx: CanvasRenderingContext2D) => void;
	close?: () => void;
}

/** Fit w×h inside maxW×maxH, preserving aspect. */
const fit = (w: number, h: number, maxW: number, maxH: number) => {
	const aspect = w / h;
	if (w > maxW) {
		w = maxW;
		h = w / aspect;
	}
	if (h > maxH) {
		h = maxH;
		w = h * aspect;
	}
	return {
		width: Math.max(1, Math.round(w)),
		height: Math.max(1, Math.round(h)),
	};
};

/** Decode at/below target size: resized ImageBitmap when possible, <img> otherwise. */
async function decode(
	file: File,
	maxWidth: number,
	maxHeight: number,
): Promise<Source> {
	const source = (
		img: CanvasImageSource,
		w: number,
		h: number,
		close?: () => void,
	): Source => {
		const { width, height } = fit(w, h, maxWidth, maxHeight);
		return {
			width,
			height,
			// Scale to destination canvas so every draw fits.
			draw: (ctx) =>
				ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height),
			close,
		};
	};

	// Single constraint keeps aspect (both dims would force exact, squishing photos);
	// from-image bakes EXIF orientation (portrait iPhone photos) into the decode.
	if (typeof createImageBitmap === "function") {
		try {
			const bitmap = await createImageBitmap(file, {
				resizeWidth: maxWidth,
				resizeQuality: "high",
				imageOrientation: "from-image",
			});
			if (bitmap.width <= maxWidth) {
				return source(bitmap, bitmap.width, bitmap.height, () =>
					bitmap.close(),
				);
			}
			bitmap.close(); // Engine ignored the options; fall back to <img>.
		} catch {
			// Options unsupported; fall back to <img>.
		}
	}

	return new Promise<Source>((resolve, reject) => {
		const img = new Image();
		const url = URL.createObjectURL(file);
		const drop = () => URL.revokeObjectURL(url);
		img.onload = async () => {
			drop();
			try {
				// <img> renders EXIF-oriented; use its bitmap so dims match pixels.
				const bitmap = await createImageBitmap(img);
				resolve(
					source(bitmap, bitmap.width, bitmap.height, () => bitmap.close()),
				);
			} catch {
				resolve(source(img, img.naturalWidth, img.naturalHeight));
			}
		};
		img.onerror = () => {
			drop();
			reject(new Error("Failed to load image"));
		};
		img.src = url;
	});
}

function paint(src: Source, w: number, h: number) {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	src.draw(ctx);
	return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
	new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

export async function compressImage(
	file: File,
	{
		maxWidth = 1920,
		maxHeight = 1920,
		quality = 0.85,
		targetFormat = "image/jpeg",
	}: CompressionOptions = {},
): Promise<CompressionResult> {
	// Undecodable format on this engine (HEIC outside Safari 17+, etc.): upload
	// the original bytes untouched instead of failing the upload.
	const src = await decode(file, maxWidth, maxHeight).catch(() => null);
	if (!src) {
		return { blob: file, originalSize: file.size, compressedSize: file.size };
	}

	try {
		const canvas = paint(src, src.width, src.height);
		const blob = canvas ? await toBlob(canvas, targetFormat, quality) : null;
		if (!blob) throw new Error("Failed to compress image");

		// Keep the original when compressing wouldn't save bytes.
		const smaller = blob.size < file.size;
		return {
			blob: smaller ? blob : file,
			originalSize: file.size,
			compressedSize: smaller ? blob.size : file.size,
		};
	} finally {
		src.close?.();
	}
}

const hex = (r: number, g: number, b: number) =>
	"#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

/**
 * The photo's favicon orb: 2 colors = left/right half averages of a tiny decode.
 * Scaling to a 2×1 canvas makes the browser's scaler do the averaging for us.
 */
export async function extractPalette(file: File): Promise<string[]> {
	let src: Source | null = null;
	try {
		src = await decode(file, 16, 16);
		const canvas = paint(src, 2, 1);
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) return [];
		const d = ctx.getImageData(0, 0, 2, 1).data;
		return [hex(d[0], d[1], d[2]), hex(d[4], d[5], d[6])];
	} catch {
		return []; // Undecodable (HEIC on non-Safari) → emoji fallback.
	} finally {
		src?.close?.();
	}
}
