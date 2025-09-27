import { decodeHTML } from "entities";

export function decodeAllEscapes(text: string): string {
	if (!text) return text;

	try {
		let decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => {
			return String.fromCodePoint(parseInt(hex, 16));
		});

		decoded = decodeHTML(decoded);

		try {
			if (/%[0-9A-Fa-f]{2}/.test(decoded)) {
				decoded = decodeURIComponent(decoded);
			}
		} catch (_uriError) {}

		decoded = decoded.replace(/\s+/g, " ").trim();

		return decoded;
	} catch (e) {
		console.error("Error during string decoding:", e);
		return text;
	}
}
