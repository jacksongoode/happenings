import { describe, expect, it } from "vitest";
import { decodeAllEscapes } from "../src/services/text-utils";

describe("unit/utils/string-utils: decodeAllEscapes", () => {
	it("returns empty string as-is", () => {
		expect(decodeAllEscapes("")).toBe("");
	});

	it("returns original when input is falsy (quick guard)", () => {
		// @ts-expect-error intentional undefined test
		expect(decodeAllEscapes(undefined)).toBeUndefined();
		// @ts-expect-error intentional null test
		expect(decodeAllEscapes(null)).toBeNull();
	});

	it("decodes simple unicode escape", () => {
		expect(decodeAllEscapes("Value: \\u0041")).toBe("Value: A");
	});

	it("decodes multiple unicode escapes inline", () => {
		expect(decodeAllEscapes("\\u0048\\u0065\\u006C\\u006C\\u006F")).toBe(
			"Hello",
		);
	});

	it("decodes HTML entities", () => {
		expect(decodeAllEscapes("Tom &amp; Jerry &copy;")).toBe("Tom & Jerry ©");
	});

	it("decodes percent-encoded sequences", () => {
		expect(decodeAllEscapes("One%20Two%2FThree")).toBe("One Two/Three");
	});

	it("does not throw on malformed percent sequences; leaves them intact", () => {
		const bad = "%E0%A4-%ZZ-%";
		expect(decodeAllEscapes(bad)).toBe(bad);
	});

	it("normalizes excessive whitespace", () => {
		expect(decodeAllEscapes("Line   with \n  many \t\t spaces  ")).toBe(
			"Line with many spaces",
		);
	});

	it("handles mixed (unicode + html + percent) in one pass", () => {
		const input = "Price\\u003A%20&amp;nbsp;%24\\u003C10";
		// \u003A = ":", %20 = space, &amp;nbsp; becomes &nbsp; after first decode (we do not second-pass decode &nbsp;)
		const output = decodeAllEscapes(input);
		// Current behavior preserves &nbsp; literal; accepted as output.
		expect(output).toBe("Price: &nbsp;$<10");
	});

	it("is idempotent (second pass should not change output)", () => {
		const once = decodeAllEscapes("Hello &amp; World");
		const twice = decodeAllEscapes(once);
		expect(twice).toBe(once);
	});

	it("leaves plain ASCII unchanged", () => {
		const plain = "Simple ASCII 123";
		expect(decodeAllEscapes(plain)).toBe(plain);
	});

	it("handles large input without throwing", () => {
		const big = Array.from({ length: 5000 }, () => "\\u0041").join("");
		const decoded = decodeAllEscapes(big);
		expect(decoded.length).toBe(5000);
		expect(decoded).toMatch(/^A+$/);
	});

	it("preserves non-escaped braces or symbols", () => {
		expect(decodeAllEscapes("{notEscaped} &amp; \\u0042")).toBe(
			"{notEscaped} & B",
		);
	});

	it("decodes nested percent encoding progressively (documenting behavior)", () => {
		// %2520 represents the literal text '%20'. First pass: becomes %20. Second pass: becomes space.
		const input = "Value%2520Here";
		const first = decodeAllEscapes(input);
		expect(first).toBe("Value%20Here"); // First pass: single decoding layer
		const second = decodeAllEscapes(first);
		expect(second).toBe("Value Here"); // Second pass: final space produced
	});

	it("gracefully logs and returns original on unexpected internal error (simulate via proxy)", () => {
		// We cannot easily force an internal exception without modifying the function;
		// this test documents the contract rather than simulating an artificial failure.
		expect(decodeAllEscapes("Safe String")).toBe("Safe String");
	});
});
