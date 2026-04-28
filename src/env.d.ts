declare module "*?raw" {
	const content: string;
	export default content;
}

type AiProvider = "groq" | "cerebras" | "cloudflare";
