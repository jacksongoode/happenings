import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiClient } from "../src/services/ai-client";

describe("services/ai-client", () => {
	afterEach(() => vi.unstubAllGlobals());

	const stubFetch = () => {
		const fetch = vi.fn(async () => Response.json({ choices: [] }));
		vi.stubGlobal("fetch", fetch);
		return fetch;
	};

	it("calls OpenRouter with its key", async () => {
		const fetch = stubFetch();
		await createAiClient("openrouter", {
			OPENROUTER_API_KEY: "or-key",
		} as any).chat.completions.create({ model: "m" });
		const [url, init] = fetch.mock.calls[0] as any;
		expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
		expect(init.headers.Authorization).toBe("Bearer or-key");
	});

	it("calls any OpenAI-compatible base URL, keyless if AI_API_KEY is unset", async () => {
		const fetch = stubFetch();
		await createAiClient(
			"http://localhost:11434/v1/",
			{} as any,
		).chat.completions.create({
			model: "m",
		});
		const [url, init] = fetch.mock.calls[0] as any;
		expect(url).toBe("http://localhost:11434/v1/chat/completions");
		expect(init.headers.Authorization).toBeUndefined();
	});

	it("throws when the OpenRouter key is missing", () => {
		expect(() => createAiClient("openrouter", {} as any)).toThrow(
			"OpenRouter API key is missing",
		);
	});

	it("throws for an unsupported provider", () => {
		expect(() => createAiClient("unknown", {} as any)).toThrow(
			"Unsupported AI provider: unknown",
		);
	});
});

describe("configuration/models", () => {
	describe("wrangler.toml model configuration", () => {
		it("should have gemma-4-26b-a4b-it as TEXT_MODEL", async () => {
			const fs = await import("fs");
			const content = fs.readFileSync("wrangler.toml", "utf-8");
			expect(content).toContain('TEXT_MODEL = "google/gemma-4-26b-a4b-it"');
		});

		it("should have gemma-4-26b-a4b-it as VISION_MODEL", async () => {
			const fs = await import("fs");
			const content = fs.readFileSync("wrangler.toml", "utf-8");
			expect(content).toContain('VISION_MODEL = "google/gemma-4-26b-a4b-it"');
		});

		it("should have openrouter as AI_PROVIDER", async () => {
			const fs = await import("fs");
			const content = fs.readFileSync("wrangler.toml", "utf-8");
			expect(content).toContain('AI_PROVIDER = "openrouter"');
		});
	});
});
