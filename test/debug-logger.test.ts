import { describe, expect, it } from "vitest";
import { type DebugInfo, DebugLogger } from "../src/services/debug-logger";

import { createMockKV } from "./helpers/mock-kv";

const USER = "user-1";

const baseInfo = (): DebugInfo => ({
	url: "https://example.com/event/123",
	parser: "ExampleParser",
	image: "https://example.com/image.jpg",
	originalSize: 100,
	processedSize: 42,
	originalContent:
		"<html><body><h1>Title</h1><script>alert(1)</script></body></html>",
	processedContent: "Title",
	aiResponse: '{"result":"ok","value":1}',
	parsedResponse: { result: "ok", value: 1 },
});

/** KV key for a debug page, matching the owner-scoped layout. */
const scopedKey = (debugUrl: string, userId = USER) => {
	const filename = debugUrl.split("/").pop();
	if (!filename) throw new Error("Unexpected debug URL format");
	return `debug:${userId}:${filename}`;
};

const filenameOf = (debugUrl: string) => {
	const filename = debugUrl.split("/").pop();
	if (!filename) throw new Error("Unexpected debug URL format");
	return filename;
};

describe("unit/services/DebugLogger", () => {
	it("produces a relative debug URL when no baseUrl is provided", async () => {
		const logger = new DebugLogger(createMockKV(), USER);
		const url = await logger.save(baseInfo());
		expect(url).toMatch(/^\/api\/debug\/content\/debug-/);
	});

	it("produces an absolute debug URL when baseUrl is provided", async () => {
		const logger = new DebugLogger(createMockKV(), USER);
		const url = await logger.save(baseInfo(), "https://prod.example");
		expect(url).toMatch(
			/^https:\/\/prod\.example\/api\/debug\/content\/debug-/,
		);
	});

	it("stores the page with escaped content and the AI response, in order", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv, USER);
		const stored = await kv.get(scopedKey(await logger.save(baseInfo())));
		if (!stored) throw new Error("Missing debug HTML");

		expect(stored).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(stored).toContain("&quot;result&quot;:&quot;ok&quot;");

		// Ordering expectations (Info -> Original -> Processed -> AI)
		const infoIndex = stored.indexOf("ℹ️ Info");
		const originalIndex = stored.indexOf("Original Raw Content");
		const processedIndex = stored.indexOf("Processed Content");
		const aiIndex = stored.indexOf("🤖 AI");

		expect(infoIndex).toBeGreaterThan(-1);
		expect(
			infoIndex < originalIndex &&
				originalIndex < processedIndex &&
				processedIndex < aiIndex,
		).toBe(true);
	});

	it("scopes debug content to its owner", async () => {
		const kv = createMockKV();
		const owner = new DebugLogger(kv, "owner-1");
		const url = await owner.save(baseInfo());
		const filename = filenameOf(url);

		expect(await owner.getContent(filename)).toContain("Original Raw Content");
		// A different user (or anonymous) must not be able to read it.
		expect(
			await new DebugLogger(kv, "intruder-2").getContent(filename),
		).toBeNull();
		expect(await new DebugLogger(kv).getContent(filename)).toBeNull();
	});
});
