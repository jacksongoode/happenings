import { describe, it, expect } from "vitest";
import { DebugLogger, type DebugInfo } from "../src/utils/debug-utils";

/**
 * Lightweight in‑memory KV mock compatible with subset used by DebugLogger.
 */
function createMockKV() {
	const store = new Map<string, string>();
	return {
		get: async (key: string) => store.get(key) ?? null,
		put: async (key: string, value: string) => {
			store.set(key, value);
		},
		delete: async (key: string) => {
			store.delete(key);
		},
		list: async ({ prefix }: { prefix: string }) => {
			const keys = [...store.keys()]
				.filter((k) => k.startsWith(prefix))
				.map((k) => ({ name: k }));
			return { keys, list_complete: true };
		},
	} as any;
}

const baseInfo = (): Omit<DebugInfo, "aiResponse" | "parsedResponse"> => ({
	url: "https://example.com/event/123",
	parser: "ExampleParser",
	image: "https://example.com/image.jpg",
	originalSize: 100,
	processedSize: 42,
	originalContent: "<html><body><h1>Title</h1><script>alert(1)</script></body></html>",
	processedContent: "Title",
});

describe("DebugLogger", () => {
	it("produces a relative debug URL when no baseUrl is provided", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv);
		const url = await logger.createDebugSession(baseInfo());
		expect(url).toMatch(/^\/api\/debug\/content\/debug-/);
	});

	it("produces an absolute debug URL when baseUrl is provided", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv);
		const url = await logger.createDebugSession(baseInfo(), "https://prod.example");
		expect(url).toMatch(/^https:\/\/prod\.example\/api\/debug\/content\/debug-/);
	});

	it("stores initial (processing) HTML and escapes original content", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv);
		const url = await logger.createDebugSession(baseInfo());
		const filenamePart = url.split("/").pop();
		expect(filenamePart).toBeTruthy();
		if (!filenamePart) throw new Error("Unexpected debug URL format");
		const filename = filenamePart;
		const stored = await kv.get(`debug:${filename}`);
		expect(stored).toBeTruthy();
		expect(stored).toContain("processing");
		// Ensure script tag was escaped
		expect(stored).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});

	it("updates session with AI raw + parsed response and preserves ordering", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv);
		const url = await logger.createDebugSession(baseInfo());
		const filenamePart = url.split("/").pop();
		expect(filenamePart).toBeTruthy();
		if (!filenamePart) throw new Error("Unexpected debug URL format");
		const filename = filenamePart;

		// Verify initial (processing) state
		const initial = await kv.get(`debug:${filename}`);
		expect(initial).toBeTruthy();
		if (!initial) throw new Error("Missing initial debug HTML");
		expect(initial).toContain("processing");

		// Perform update
		await logger.updateDebugSession(url, {
			...baseInfo(),
			aiResponse: '{"result":"ok","value":1}',
			parsedResponse: { result: "ok", value: 1 },
		});

		// Re-fetch after update
		const updated = await kv.get(`debug:${filename}`);
		expect(updated).toBeTruthy();
		if (!updated) throw new Error("Missing updated debug HTML");

		// Confirm completion state & AI payload
				expect(updated).toContain('meta name="debug-status" content="complete"');
				expect(updated).toContain('"result":"ok"');

		// Ordering expectations (Info -> Original -> Processed -> AI)
		const infoIndex = updated.indexOf("ℹ️ Info");
		const originalIndex = updated.indexOf("Original Raw Content");
		const processedIndex = updated.indexOf("Processed Content");
		const aiIndex = updated.indexOf("🤖 AI");

		expect(infoIndex).toBeGreaterThan(-1);
		expect(originalIndex).toBeGreaterThan(-1);
		expect(processedIndex).toBeGreaterThan(-1);
		expect(aiIndex).toBeGreaterThan(-1);
		expect(infoIndex < originalIndex && originalIndex < processedIndex && processedIndex < aiIndex).toBe(
			true,
		);
	});

	it("does nothing when updateDebugSession called with empty URL", async () => {
		const kv = createMockKV();
		const logger = new DebugLogger(kv);
		await logger.updateDebugSession("", {
			...baseInfo(),
			aiResponse: "{}",
			parsedResponse: {},
		});
		// KV should remain empty
		const list = await kv.list({ prefix: "debug:" });
		expect(list.keys.length).toBe(0);
	});
});