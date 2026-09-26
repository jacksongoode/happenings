import { describe, expect, it } from "vitest";
import { type DebugInfo, DebugLogger } from "../src/services/debug-logger";

import { createMockKV } from "./helpers/mock-kv";

const USER = "user-1";

const baseInfo = (): Omit<DebugInfo, "aiResponse" | "parsedResponse"> => ({
	url: "https://example.com/event/123",
	parser: "ExampleParser",
	image: "https://example.com/image.jpg",
	originalSize: 100,
	processedSize: 42,
	originalContent:
		"<html><body><h1>Title</h1><script>alert(1)</script></body></html>",
	processedContent: "Title",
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
		const url = await logger.createDebugSession(baseInfo());
		expect(url).toMatch(/^\/api\/debug\/content\/debug-/);
	});

	it("produces an absolute debug URL when baseUrl is provided", async () => {
		const logger = new DebugLogger(createMockKV(), USER);
		const url = await logger.createDebugSession(
			baseInfo(),
			"https://prod.example",
		);
		expect(url).toMatch(
			/^https:\/\/prod\.example\/api\/debug\/content\/debug-/,
		);
	});

	it("stores initial (processing) HTML and escapes original content", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv, USER);
		const url = await logger.createDebugSession(baseInfo());
		const stored = await kv.get(scopedKey(url));
		expect(stored).toBeTruthy();
		expect(stored).toContain("processing");
		// Ensure script tag was escaped
		expect(stored).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});

	it("updates session with AI raw + parsed response and preserves ordering", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv, USER);
		const url = await logger.createDebugSession(baseInfo());
		const key = scopedKey(url);

		// Verify initial (processing) state
		const initial = await kv.get(key);
		expect(initial).toBeTruthy();
		expect(initial).toContain("processing");

		// Perform update
		await logger.updateDebugSession(url, {
			...baseInfo(),
			aiResponse: '{"result":"ok","value":1}',
			parsedResponse: { result: "ok", value: 1 },
		});

		// Re-fetch after update
		const updated = await kv.get(key);
		expect(updated).toBeTruthy();
		if (!updated) throw new Error("Missing updated debug HTML");

		// Confirm completion state & AI payload
		expect(updated).toContain('meta name="debug-status" content="complete"');
		expect(updated).toContain("&quot;result&quot;:&quot;ok&quot;");

		// Ordering expectations (Info -> Original -> Processed -> AI)
		const infoIndex = updated.indexOf("ℹ️ Info");
		const originalIndex = updated.indexOf("Original Raw Content");
		const processedIndex = updated.indexOf("Processed Content");
		const aiIndex = updated.indexOf("🤖 AI");

		expect(infoIndex).toBeGreaterThan(-1);
		expect(originalIndex).toBeGreaterThan(-1);
		expect(processedIndex).toBeGreaterThan(-1);
		expect(aiIndex).toBeGreaterThan(-1);
		expect(
			infoIndex < originalIndex &&
				originalIndex < processedIndex &&
				processedIndex < aiIndex,
		).toBe(true);
	});

	it("does nothing when updateDebugSession called with empty URL", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv, USER);
		await logger.updateDebugSession("", {
			...baseInfo(),
			aiResponse: "{}",
			parsedResponse: {},
		});
		// KV should remain empty
		const list = await kv.list({ prefix: "debug:" });
		expect(list.keys.length).toBe(0);
	});

	it("scopes debug content to its owner", async () => {
		const kv = createMockKV();
		const owner = new DebugLogger(kv, "owner-1");
		const url = await owner.createDebugSession(baseInfo());
		const filename = filenameOf(url);

		expect(await owner.getContent(filename)).toContain("processing");
		// A different user (or anonymous) must not be able to read it.
		expect(
			await new DebugLogger(kv, "intruder-2").getContent(filename),
		).toBeNull();
		expect(await new DebugLogger(kv).getContent(filename)).toBeNull();
	});
});
