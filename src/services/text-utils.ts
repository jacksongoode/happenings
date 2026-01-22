import { decodeHTML } from "entities";

/**
 * Decodes HTML entities, Unicode escapes, and URI components from a string.
 * Also normalizes multiple whitespaces into a single space.
 * @param {string} text - The text string to decode and normalize.
 * @returns {string} The decoded and normalized text string.
 */
export function decodeAllEscapes(text: string): string {
	if (!text) return text;

	try {
		// 1. Handle Unicode escapes (e.g. \u0026)
		let decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => {
			return String.fromCodePoint(parseInt(hex, 16));
		});

		// 2. Handle HTML entities
		decoded = decodeHTML(decoded);

		// 3. Handle escaped slashes
		decoded = decoded.replace(/\\\//g, "/");

		// 4. Handle URI components if present
		try {
			if (/%[0-9A-Fa-f]{2}/.test(decoded)) {
				decoded = decodeURIComponent(decoded);
			}
		} catch (_uriError) {}

		// 4. Normalize whitespace
		return decoded.replace(/\s+/g, " ").trim();
	} catch (e) {
		console.error("Error during string decoding:", e);
		return text;
	}
}

/**
 * Surgically removes noise from HTML while preserving important semantic content for AI.
 * Removes scripts, styles, navigation, and other boilerplate elements.
 * @param {string} html - The raw HTML string to clean.
 * @returns {string} A simplified text-only representation of the content.
 */
export function cleanHtmlForAi(html: string): string {
	if (!html) return "";
	return html
		.replace(/<style[^>]*>.*?<\/style>/gs, " ")
		.replace(/<script[^>]*>.*?<\/script>/gs, " ")
		.replace(
			/<(nav|footer|aside|header|noscript|svg|form|iframe)[^>]*>.*?<\/\1>/gs,
			" ",
		)
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<(p|div|h[1-6]|li|tr|section|article|main)[^>]*>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/[ \t]+/g, " ")
		.replace(/\n\s*\n/g, "\n")
		.trim();
}
