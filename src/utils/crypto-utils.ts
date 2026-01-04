/**
 * Generates a short MD5 hash for a given buffer.
 * Primarily used for generating consistent filenames for images in R2.
 * @param buffer The data buffer to hash.
 * @returns A promise resolving to a 16-character hex string.
 */
export async function generateImageHash(buffer: ArrayBuffer): Promise<string> {
	const hashBuffer = await crypto.subtle.digest("MD5", buffer);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	const fullHashHex = hashArray
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
	return fullHashHex.substring(0, 16);
}
