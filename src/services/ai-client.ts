import { Cerebras } from "@cerebras/cerebras_cloud_sdk";
import Groq from "groq-sdk";
import type { AiProvider } from "../declarations";

// Define a unified interface for AI chat completion clients.
export interface AiClient {
	chat: {
		completions: {
			create(params: any): Promise<any>;
		};
	};
}

// Adapter for the Groq SDK to conform to the AiClient interface.
class GroqClient implements AiClient {
	chat: AiClient["chat"];
	private client: Groq;
	constructor(apiKey: string) {
		this.client = new Groq({ apiKey });
		this.chat = this.client.chat;
	}
}

// Adapter for the Cerebras SDK to conform to the AiClient interface.
class CerebrasClient implements AiClient {
	chat: AiClient["chat"];
	private client: Cerebras;
	constructor(apiKey: string) {
		this.client = new Cerebras({ apiKey });
		this.chat = this.client.chat;
	}
}

// Factory to create an AI client based on the specified provider.
export const AiClientFactory = {
	createClient: (
		provider: AiProvider,
		groqApiKey: string,
		cerebrasApiKey: string,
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
			default:
				throw new Error(`Unsupported AI provider: ${provider}`);
		}
	},
};
