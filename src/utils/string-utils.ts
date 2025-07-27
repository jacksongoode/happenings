import { decodeHTML } from "entities";

/**
 * Decodes various escape sequences in a text string, including HTML entities,
 * JavaScript Unicode escapes, and URI components.
 *
 * @param text The text string to decode.
 * @returns The decoded text string, or the original string if decoding fails or text is empty.
 */
export function decodeAllEscapes(text: string): string {
	if (!text) return text;

	try {
		// Step 1: Handle JavaScript unicode escapes (e.g., \uXXXX)
		let decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => {
			return String.fromCodePoint(parseInt(hex, 16));
		});

		// Step 2: Use 'entities' package for comprehensive HTML entity decoding (e.g., &, &#123;)
		decoded = decodeHTML(decoded);

		// Step 3: Try URI component decoding for percent-encoded characters (e.g., %20)
		// This is done cautiously as it can throw errors if the string is not a valid URI component.
		try {
			// Only attempt decodeURIComponent if it contains percent-encoded patterns
			if (/%[0-9A-Fa-f]{2}/.test(decoded)) {
				decoded = decodeURIComponent(decoded);
			}
		} catch (uriError) {
			// Log URI decoding errors but continue with the partially decoded string.
			// console.warn('URI decoding failed for a portion of the string:', uriError);
		}

		// Step 4: Final cleanup - normalize multiple whitespace characters to a single space and trim.
		decoded = decoded.replace(/\s+/g, " ").trim();

		return decoded;
	} catch (e) {
		// Log general decoding errors and return the original text to prevent crashes.
		console.error("Error during string decoding:", e);
		return text;
	}
}
