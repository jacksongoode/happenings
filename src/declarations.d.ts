declare module "*?raw" {
	const content: string;
	export default content;
}

interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	AI: Ai;
	ASSETS?: Fetcher;
	IMAGE_BUCKET: R2Bucket;
	PUBLIC_WORKER_URL: string;
	MAX_AI_CONTENT_LENGTH: number;
}
