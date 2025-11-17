declare module "*?raw" {
	const content: string;
	export default content;
}

export type AiProvider = "groq" | "cerebras";

export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	CEREBRAS_API_KEY: string;
	AI_PROVIDER?: AiProvider;
	AI: Ai;
	ASSETS?: Fetcher;
	IMAGE_BUCKET: R2Bucket;
	PUBLIC_WORKER_URL: string;
	MAX_AI_CONTENT_LENGTH: number;
	RETRY_COUNT?: number;
	// Optional model overrides for Groq SDK usage
	GROQ_TEXT_MODEL?: string;
	GROQ_VISION_MODEL?: string;
}
