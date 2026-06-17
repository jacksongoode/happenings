import type { Ai, KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import type { EntryDetails } from "../../common/types";
import { RetriableError, retry } from "../../common/utils/retry";
import { isValidUrl } from "../../common/utils/url";
import type { AiClient } from "./ai-client";
import { DebugLogger } from "./debug-logger";
import eventPromptTemplate from "./prompts/event.txt?raw";
import eventPhotoPromptTemplate from "./prompts/event-photo.txt?raw";
import { parseAiResponse, getFallback } from "./ai-parser";
import { ContentFetcherService } from "./content-fetcher";
import { BOT_CHALLENGE_SENTINEL } from "./parsers/bot-challenge";

/**
 * Service for fetching, parsing, and extracting event details from URLs and photos using AI.
 * Handles caching, custom parsers (e.g., Instagram), and fallback mechanisms.
 */
export class EventParserService {
	private debugLogger: DebugLogger;

	constructor(
		private textClient: AiClient,
		private visionClient: AiClient,
		private kv: KVNamespace,
		private imageBucket: R2Bucket,
		private publicWorkerUrl: string,
		private maxContentLength: number,
		private textModel: string,
		private visionModel: string,
		private retryCount: number,
		private fetcher: ContentFetcherService,
		private workersAi?: Ai,
		private urlAiModel?: string,
	) {
		this.debugLogger = new DebugLogger(this.kv);
		// Remove trailing slash if present
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	private stripBase64DataUris(text: string | null): string | null {
		if (!text) return text;
		if (text.includes("data:image")) {
			return text.replace(
				/data:image\/[^;]+;base64,[a-zA-Z0-9+/]+=*/g,
				"[IMAGE_DATA_REMOVED]",
			);
		}
		return text;
	}

	private async callVision(
		messages: any,
		retryDelayMs = 250,
	): Promise<string | null> {
		return retry(
			async () => {
				try {
					const c = await this.visionClient.chat.completions.create({
						model: this.visionModel,
						messages: messages as any,
						temperature: 0.1,
						max_tokens: 4096,
						response_format: { type: "json_object" },
					});
					const text = c.choices[0]?.message?.content;
					if (!text) {
						throw new RetriableError("No content in Groq vision response");
					}
					return text;
				} catch (err) {
					console.warn("Groq vision API error, retrying...", err);
					throw new RetriableError("Groq vision API error");
				}
			},
			this.retryCount,
			retryDelayMs,
		).catch((err) => {
			console.error("Groq vision API error (after retries):", err);
			return null;
		});
	}

	private _preparePromptContext(
		promptTemplate: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		postDate?: string,
	) {
		const currentYear = new Date().getFullYear();
		const currentTimezone =
			visitorTimezone ??
			Intl.DateTimeFormat().resolvedOptions().timeZone ??
			"UTC";
		const browserLanguage =
			visitorLanguage ||
			Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
			"en";

		let processedPrompt = promptTemplate
			.replace("{{CURRENT_YEAR}}", currentYear.toString())
			.replace("{{TIMEZONE}}", currentTimezone)
			.replace("{{BROWSER_LANGUAGE}}", browserLanguage);

		if (postDate) {
			processedPrompt += `\n\nContext: The content being analyzed was posted on ${postDate}. Use this to resolve relative dates like "this Saturday" or "tomorrow".`;
		}

		return processedPrompt;
	}

	/**
	 * Parses event details from a photo URL using a vision model.
	 * @param photoUrl The publicly accessible URL of the photo (e.g., R2 public URL).
	 * @param visitorTimezone Optional visitor timezone.
	 * @param visitorLanguage Optional visitor language (e.g., "en", "es").
	 * @returns A promise resolving to the extracted event details object.
	 */
	async parseEventDetailsFromPhotoUrl(
		photoUrl: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		base64Data?: string,
	) {
		const startTime = performance.now();
		const timings: Record<string, number> = {};

		if (!base64Data && !isValidUrl(photoUrl)) {
			console.warn("Invalid photo URL provided for analysis:", photoUrl);
			return getFallback();
		}

		try {
			const processStart = performance.now();
			const processedPrompt = this._preparePromptContext(
				eventPhotoPromptTemplate,
				visitorTimezone,
				visitorLanguage,
			);
			timings.process = performance.now() - processStart;

			const imageUrlPayload = base64Data
				? { url: base64Data }
				: { url: photoUrl };

			// Prepare messages for Groq Vision API using the photo URL
			const messages: any = [
				{ role: "system", content: processedPrompt },
				{
					role: "user",
					content: [
						{
							type: "text",
							text: "Extract event details from the following image. Provide the response strictly as JSON.",
						},
						{
							type: "image_url",
							image_url: imageUrlPayload,
						},
					],
				},
			];

			const aiStart = performance.now();
			let text = await this.callVision(messages);
			timings.ai = performance.now() - aiStart;

			if (text === null) return null;

			if (!text) {
				console.warn("No content in Groq vision response.");
				return getFallback();
			}

			// Architecturally prevent base64 data URIs from leaking back into our DB or KV if the LLM hallucinates it.
			text = this.stripBase64DataUris(text);

			const details = parseAiResponse(text!, photoUrl, photoUrl);

			if (!details.title) {
				console.warn("Missing required fields after photo URL parsing");
				return getFallback();
			}

			timings.total = performance.now() - startTime;
			console.log(
				`[Photo Analysis] ${photoUrl} took ${timings.total.toFixed(0)}ms (AI: ${timings.ai.toFixed(0)}ms)`,
			);

			return details;
		} catch (error) {
			console.error(`Error during photo URL parsing for ${photoUrl}:`, error);
			return getFallback();
		}
	}

	/**
	 * Main method to fetch content from a URL, parse it using AI, and extract event details.
	 */
	async parseEventDetails(
		url: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		baseUrl?: string,
		ctx?: ExecutionContext,
	) {
		const startTime = performance.now();
		const timings: Record<string, number> = {};

		const decodedUrl = decodeURIComponent(url);
		const cacheKey = `analysis:${decodedUrl}`;
		let image: string | undefined;

		try {
			const {
				parser,
				initialContent,
				contentForAI,
				imageUploadPromise,
				postDateHint,
				image: initialImage,
			} = await this.fetcher.fetchAndPrepareContent(
				decodedUrl,
				baseUrl,
				timings,
			);
			image = initialImage;

			const text =
				initialContent === BOT_CHALLENGE_SENTINEL && this.workersAi
					? await this.runUrlExtraction(
							decodedUrl,
							visitorTimezone,
							visitorLanguage,
							timings,
						)
					: await this.runTextExtraction(
							contentForAI,
							visitorTimezone,
							visitorLanguage,
							postDateHint,
							timings,
						);

			const r2Url = await imageUploadPromise;
			if (r2Url) image = r2Url;

			if (!text) return getFallback({ image });

			timings.total = performance.now() - startTime;
			console.log(
				`[Link Analysis] ${decodedUrl} took ${timings.total.toFixed(0)}ms (Fetch: ${timings.fetch?.toFixed(0)}ms, AI: ${timings.ai?.toFixed(0)}ms)`,
			);

			const details = parseAiResponse(text, image, decodedUrl);

			if (!details.title) {
				console.error("Missing required fields after parsing");
				return getFallback({ image });
			}

			if (ctx) {
				ctx.waitUntil(
					this.persistAnalysisArtifacts({
						cacheKey,
						details,
						decodedUrl,
						parserName: parser?.constructor.name,
						image,
						initialContent,
						contentForAI,
						text,
						timings,
						baseUrl,
					}),
				);
			} else {
				await this.persistAnalysisArtifacts({
					cacheKey,
					details,
					decodedUrl,
					parserName: parser?.constructor.name,
					image,
					initialContent,
					contentForAI,
					text,
					timings,
					baseUrl,
				});
			}

			return details;
		} catch (error) {
			console.error(`Error during event URL parsing for ${url}:`, error);
			return getFallback({ image });
		}
	}

	private async runTextExtraction(
		contentForAI: string,
		visitorTimezone: string | undefined,
		visitorLanguage: string | undefined,
		postDateHint: string | undefined,
		timings: Record<string, number>,
		retryDelayMs = 500,
	): Promise<string | null> {
		const processedPrompt = this._preparePromptContext(
			eventPromptTemplate,
			visitorTimezone,
			visitorLanguage,
			postDateHint,
		);

		const aiStart = performance.now();
		const text = await retry(
			async () => {
				try {
					const completion = await (
						this.textClient as any
					).chat.completions.create({
						model: this.textModel,
						messages: [
							{ role: "system", content: processedPrompt },
							{ role: "user", content: contentForAI },
						],
						temperature: 0.1,
						response_format: { type: "json_object" },
					});
					const content = completion.choices[0]?.message?.content;
					if (!content) {
						throw new RetriableError("No content in AI text response");
					}
					return content;
				} catch (err) {
					if (err instanceof RetriableError) throw err;
					console.warn("AI text API error, retrying...", err);
					throw new RetriableError("AI text API error");
				}
			},
			this.retryCount,
			retryDelayMs,
		).catch((err) => {
			console.error("AI text API error (after retries):", err);
			return null;
		});
		timings.ai = performance.now() - aiStart;
		return text;
	}

	private async runUrlExtraction(
		url: string,
		visitorTimezone: string | undefined,
		visitorLanguage: string | undefined,
		timings: Record<string, number>,
	): Promise<string | null> {
		if (!this.workersAi) return null;
		const system = this._preparePromptContext(
			eventPromptTemplate,
			visitorTimezone,
			visitorLanguage,
		);
		const aiStart = performance.now();
		try {
			const r = (await this.workersAi.run(
				(this.urlAiModel ?? "@cf/openai/gpt-oss-120b") as any,
				{
					messages: [
						{ role: "system", content: system },
						{
							role: "user",
							content: `Visit ${url} and extract the event details as JSON.`,
						},
					],
					temperature: 0.1,
					web_search_options: { search: true },
				} as any,
			)) as any;
			timings.ai = performance.now() - aiStart;
			return (
				(typeof r === "string" ? r : (r?.response ?? r?.output_text ?? "")) ||
				null
			);
		} catch (err) {
			timings.ai = performance.now() - aiStart;
			console.warn("AI URL fetch error:", err);
			return null;
		}
	}

	private buildDebugInfoBase(
		decodedUrl: string,
		parserName: string | undefined,
		image: string | undefined,
		initialContent: string | Record<string, any>,
		contentForAI: string,
	) {
		return {
			url: decodedUrl,
			parser: parserName,
			image,
			originalSize:
				typeof initialContent === "string"
					? initialContent.length
					: JSON.stringify(initialContent).length,
			processedSize: contentForAI.length,
			originalContent: initialContent,
			processedContent: contentForAI,
		};
	}

	private async persistAnalysisArtifacts(params: {
		cacheKey: string;
		details: EntryDetails;
		decodedUrl: string;
		parserName: string | undefined;
		image: string | undefined;
		initialContent: string | Record<string, any>;
		contentForAI: string;
		text: string;
		timings: Record<string, number>;
		baseUrl?: string;
	}): Promise<void> {
		const {
			cacheKey,
			details,
			decodedUrl,
			parserName,
			image,
			initialContent,
			contentForAI,
			text,
			timings,
			baseUrl,
		} = params;
		try {
			const baseDebugInfo = this.buildDebugInfoBase(
				decodedUrl,
				parserName,
				image,
				initialContent,
				contentForAI,
			);
			const debugUrl = await this.debugLogger.createDebugSession(
				{
					...baseDebugInfo,
					performance: { ...timings },
				},
				baseUrl,
			);

			await Promise.all([
				this.kv.put(cacheKey, JSON.stringify(details), {
					expirationTtl: 86400,
				}),
				this.debugLogger.updateDebugSession(debugUrl, {
					...baseDebugInfo,
					aiResponse: text,
					performance: timings,
					parsedResponse: details,
				}),
			]);
		} catch (error) {
			console.warn("Non-critical analysis persistence failed:", error);
		}
	}

	/** Utility method to retrieve debug content from KV storage. */
	async getDebugContent(filename: string): Promise<string | null> {
		try {
			return await this.kv.get(`debug:${filename}`);
		} catch (error) {
			console.error("Failed to retrieve debug content:", error);
			return null;
		}
	}

	/** List all debug files stored in KV. */
	async listDebugFiles(): Promise<string[]> {
		try {
			const list = await this.kv.list({ prefix: "debug:" });
			return list.keys.map((key) => key.name.replace("debug:", ""));
		} catch (error) {
			console.error("Failed to list debug files:", error);
			return [];
		}
	}
}
