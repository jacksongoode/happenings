import { Cerebras } from "@cerebras/cerebras_cloud_sdk";
import type { Ai } from "@cloudflare/ai";
import Groq from "groq-sdk";

// Define a unified interface for AI chat completion clients.
export interface AiClient {
	chat: {
		completions: {
			create(params: any): Promise<any>;
		};
	};
}

export type AiProvider = "groq" | "cerebras" | "cloudflare";

// Adapter for the Groq SDK to conform to the AiClient interface.
class GroqClient implements AiClient {
	private client: Groq;
	chat: AiClient["chat"];
	constructor(apiKey: string) {
		this.client = new Groq({ apiKey });
		this.chat = this.client.chat;
	}
}

// Adapter for the Cerebras SDK to conform to the AiClient interface.
class CerebrasClient implements AiClient {
	private client: Cerebras;
	chat: AiClient["chat"];
	constructor(apiKey: string) {
		this.client = new Cerebras({ apiKey });
		this.chat = this.client.chat;
	}
}

// Adapter for Cloudflare Workers AI (`env.AI.run` returns `{response}` not `choices`).
class CloudflareAiClient implements AiClient {
	chat: AiClient["chat"];
	constructor(private ai: Ai) {
		this.chat = {
			completions: {
				create: async (params: any) => {
					const { model, messages, stream, ...rest } = params;
					const result: any = await this.ai.run(
						(model || "@cf/google/gemma-4-26b-a4b-it") as any,
						{ messages, stream: !!stream, ...rest },
					);
					if (result?.response)
						return { choices: [{ message: { content: result.response } }] };
					if (result?.choices) return result;
					return {
						choices: [
							{
								message: {
									content:
										typeof result === "string"
											? result
											: JSON.stringify(result),
								},
							},
						],
					};
				},
			},
		};
	}
}

// Factory to create an AI client based on the specified provider.
export const AiClientFactory = {
	createClient: (
		provider: AiProvider,
		groqApiKey: string,
		cerebrasApiKey: string,
		cloudflareAi?: Ai,
	): AiClient => {
		switch (provider) {
			case "groq":
				if (!groqApiKey) {
					throw new Error("Groq API key is missing");
				}
				return new GroqClient(groqApiKey);
			case "cerebras":
				if (!cerebrasApiKey) {
					throw new Error("Cerebras API key is missing");
				}
				return new CerebrasClient(cerebrasApiKey);
			case "cloudflare":
				if (!cloudflareAi) {
					throw new Error("Cloudflare AI binding is missing");
				}
				return new CloudflareAiClient(cloudflareAi);
			default:
				throw new Error(`Unsupported AI provider: ${provider}`);
		}
	},
};
