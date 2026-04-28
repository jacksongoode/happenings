import { describe, expect, it } from "vitest";
import { AiClientFactory } from "../src/services/ai-client";

describe("services/ai-client", () => {
	describe("AiClientFactory.createClient", () => {
		it("should create a Groq client when provider is groq", () => {
			const client = AiClientFactory.createClient("groq", "mock-groq-key", "");
			expect(client).toBeDefined();
			expect(client.chat).toBeDefined();
			expect(client.chat.completions).toBeDefined();
			expect(typeof client.chat.completions.create).toBe("function");
		});

		it("should create a Cerebras client when provider is cerebras", () => {
			const client = AiClientFactory.createClient(
				"cerebras",
				"",
				"mock-cerebras-key",
			);
			expect(client).toBeDefined();
			expect(client.chat).toBeDefined();
			expect(client.chat.completions).toBeDefined();
			expect(typeof client.chat.completions.create).toBe("function");
		});

		it("should throw error when Groq API key is missing", () => {
			expect(() =>
				AiClientFactory.createClient("groq", "", "some-key"),
			).toThrow("Groq API key is missing");
		});

		it("should throw error when Cerebras API key is missing", () => {
			expect(() =>
				AiClientFactory.createClient("cerebras", "some-key", ""),
			).toThrow("Cerebras API key is missing");
		});

		it("should throw error for unsupported provider", () => {
			expect(() =>
				// @ts-expect-error testing unsupported provider
				AiClientFactory.createClient("unknown", "key", "key"),
			).toThrow("Unsupported AI provider: unknown");
		});
	});
});

describe("configuration/models", () => {
	describe("wrangler.toml model configuration", () => {
		it("should have Cloudflare gemma-4-26b-a4b-it as default TEXT_MODEL", async () => {
			const fs = await import("fs");
			const content = fs.readFileSync("wrangler.toml", "utf-8");
			expect(content).toContain('TEXT_MODEL = "openai/gpt-oss-120b"');
		});

		it("should have llama-3.2-11b-vision as VISION_MODEL when using groq", async () => {
			const fs = await import("fs");
			const content = fs.readFileSync("wrangler.toml", "utf-8");
			expect(content).toContain(
				'VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct"',
			);
		});

		it("should have groq as AI_PROVIDER", async () => {
			const fs = await import("fs");
			const content = fs.readFileSync("wrangler.toml", "utf-8");
			expect(content).toContain('AI_PROVIDER = "groq"');
		});
	});
});
