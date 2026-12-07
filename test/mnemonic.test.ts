import { describe, expect, it } from "vitest";
import { mnemonicFor } from "../client/js/mnemonic";

describe("unit/client/mnemonic: mnemonicFor", () => {
	it("inserts the emoji word into a three-word phrase", () => {
		const phrase = mnemonicFor("🦊", "fox");
		expect(phrase.split(" ")).toHaveLength(3);
		expect(phrase.split(" ")[1]).toBe("fox");
	});

	it("falls back to the emoji when no word is known", () => {
		expect(mnemonicFor("🦊").split(" ")[1]).toBe("🦊");
	});

	it("varies between calls", () => {
		const phrases = new Set(
			Array.from({ length: 20 }, () => mnemonicFor("🦊", "fox")),
		);
		expect(phrases.size).toBeGreaterThan(1);
	});
});
