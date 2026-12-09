// Unified interface for AI chat completion clients.
export interface AiClient {
	chat: {
		completions: {
			create(params: any): Promise<any>;
		};
	};
}

const OPENROUTER_URL = "https://openrouter.ai/api/v1";

// Any OpenAI-compatible chat completions API (OpenRouter, Ollama, llama.cpp, vLLM, ...).
class OpenAiCompatibleClient implements AiClient {
	chat: AiClient["chat"];
	constructor(baseUrl: string, apiKey?: string) {
		this.chat = {
			completions: {
				create: async (params: any) => {
					const res = await fetch(
						`${baseUrl.replace(/\/$/, "")}/chat/completions`,
						{
							method: "POST",
							headers: {
								"Content-Type": "application/json",
								...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
							},
							body: JSON.stringify(params),
						},
					);
					if (!res.ok) {
						const errText = await res.text();
						throw new Error(
							`AI API error ${res.status} from ${baseUrl}: ${errText.slice(0, 300)}`,
						);
					}
					return res.json();
				},
			},
		};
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

/**
 * `provider` is "openrouter", "cloudflare" (Workers AI binding), or the base URL of
 * any OpenAI-compatible API, e.g. "http://localhost:11434/v1", authed by AI_API_KEY.
 */
export function createAiClient(
	provider: string,
	env: Pick<Env, "AI" | "OPENROUTER_API_KEY" | "AI_API_KEY">,
): AiClient {
	if (provider === "cloudflare") {
		if (!env.AI) throw new Error("Cloudflare AI binding is missing");
		return new CloudflareAiClient(env.AI);
	}
	if (provider === "openrouter") {
		if (!env.OPENROUTER_API_KEY)
			throw new Error("OpenRouter API key is missing");
		return new OpenAiCompatibleClient(OPENROUTER_URL, env.OPENROUTER_API_KEY);
	}
	if (/^https?:\/\//.test(provider))
		return new OpenAiCompatibleClient(provider, env.AI_API_KEY);
	throw new Error(`Unsupported AI provider: ${provider}`);
}
