import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import type { EntryDetails } from "../../common/types";
import { RetriableError, retry } from "../../common/utils/retry";
import { isValidUrl } from "../../common/utils/url";
import { resolveTimezone } from "../utils/datetime-server";
import { AiClientFactory, type AiClient, type AiProvider } from "./ai-client";
import { DebugLogger } from "./debug-logger";
import { errorMessage, track } from "./metrics";
import eventPromptTemplate from "./prompts/event.txt?raw";
import { parseAiResponse, getFallback } from "./ai-parser";
import { ContentFetcherService, type FetchResult } from "./content-fetcher";
import { BOT_CHALLENGE_SENTINEL } from "./parsers/bot-challenge";
import { InstagramParser } from "./parsers/instagram";

/**
 * Service for fetching, parsing, and extracting event details from URLs and photos using AI.
 * Handles caching, custom parsers (e.g., Instagram), and fallback mechanisms.
 */
export class EventParserService {
	private debugLogger: DebugLogger;

	static create(env: Env, userId?: string): EventParserService {
		const textProvider = env.AI_PROVIDER as AiProvider;
		// Vision can use a different provider/model than text; default to the
		// same provider when VISION_PROVIDER is unset.
		const visionProvider: AiProvider = env.VISION_PROVIDER || textProvider;
		const createClient = (provider: AiProvider) =>
			AiClientFactory.createClient(
				provider,
				env.GROQ_API_KEY,
				env.CEREBRAS_API_KEY,
				env.AI as any,
				env.OPENROUTER_API_KEY,
			);
		const textClient = createClient(textProvider);
		const visionClient = createClient(visionProvider);

		const fetcher = new ContentFetcherService(
			env.HAPPENINGS as KVNamespace,
			env.IMAGE_BUCKET as any,
			env.PUBLIC_WORKER_URL,
			env.MAX_AI_CONTENT_LENGTH,
			env.SCRAPINGANT_API_KEY,
		);

		return new EventParserService(
			textClient,
			visionClient,
			env.HAPPENINGS as KVNamespace,
			env.IMAGE_BUCKET as any,
			env.PUBLIC_WORKER_URL,
			env.MAX_AI_CONTENT_LENGTH,
			env.TEXT_MODEL ||
				(env.AI_PROVIDER === "cerebras"
					? "qwen-3-235b-a22b-instruct-2507"
					: "openai/gpt-oss-20b"),
			env.VISION_MODEL ||
				(env.VISION_PROVIDER === "openrouter"
					? "google/gemma-4-26b-a4b-it"
					: "qwen/qwen3.6-27b"),
			env.RETRY_COUNT || 3,
			fetcher,
			userId,
		);
	}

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
		readonly fetcher: ContentFetcherService,
		private userId?: string,
	) {
		this.debugLogger = new DebugLogger(this.kv, this.userId);
		// Remove trailing slash if present
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	/**
	 * Single retrying chat call. JSON mode (response_format) is intentionally not
	 * used — it's unreliable across providers; loose JSON is repaired downstream
	 * by parseAiResponse/jsonrepair.
	 */
	private async callModel(
		client: AiClient,
		model: string,
		messages: any,
		retryDelayMs = 500,
		maxTokens?: number,
	): Promise<string> {
		return retry(
			async () => {
				const start = Date.now();
				try {
					const c = await client.chat.completions.create({
						model,
						messages,
						temperature: 0.1,
						...(maxTokens ? { max_tokens: maxTokens } : {}),
					});
					const text = c.choices[0]?.message?.content;
					if (!text) throw new RetriableError("No content in AI response");
					track("ai", { ok: true, ms: Date.now() - start, detail: { model } });
					return text;
				} catch (err) {
					track("ai", {
						ok: false,
						ms: Date.now() - start,
						detail: { model, error: errorMessage(err) },
					});
					if (err instanceof RetriableError) throw err;
					throw new RetriableError("AI API error");
				}
			},
			this.retryCount,
			retryDelayMs,
		);
	}

	private _preparePromptContext(
		visitorTimezone?: string,
		visitorLanguage?: string,
		postDate?: string,
	) {
		// The visitor's own timezone, sent from their browser (e.g. "Asia/Tokyo").
		const currentTimezone = resolveTimezone(visitorTimezone);
		// "Today" means today in THAT timezone — the anchor day for relative dates.
		// The locale (en-US) only shapes the text ("Tuesday, March 3, 2026");
		// the timezone is the visitor's own.
		const today = new Intl.DateTimeFormat("en-US", {
			timeZone: currentTimezone,
			dateStyle: "full",
		}).format(new Date());
		const browserLanguage =
			visitorLanguage ||
			Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
			"en";

		let processedPrompt = eventPromptTemplate
			.replace("{{TODAY}}", today)
			.replace("{{TIMEZONE}}", currentTimezone)
			.replace("{{BROWSER_LANGUAGE}}", browserLanguage);

		if (postDate) {
			processedPrompt += `\n\nContext: The content being analyzed was posted on ${postDate}. Use this to resolve relative dates like "this Saturday" or "tomorrow".`;
		}

		return processedPrompt;
	}

	/**
	 * Parses event details from a photo URL using a vision model.
	 */
	async parseEventDetailsFromPhotoUrl(
		photoUrl: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		base64Data?: string,
		baseUrl?: string,
	) {
		const startTime = performance.now();
		const timings: Record<string, number> = {};

		if (!base64Data && !isValidUrl(photoUrl)) {
			console.warn("Invalid photo URL provided for analysis:", photoUrl);
			return null;
		}

		try {
			const processStart = performance.now();
			const processedPrompt = this._preparePromptContext(
				visitorTimezone,
				visitorLanguage,
			);
			timings.process = performance.now() - processStart;

			const aiStart = performance.now();
			const imageContent = [
				{
					type: "text",
					text: "Extract event details from the following image. Provide the response strictly as JSON.",
				},
				{ type: "image_url", image_url: { url: base64Data || photoUrl } },
			];
			const text = await this.callModel(
				this.visionClient,
				this.visionModel,
				[
					{ role: "system", content: processedPrompt },
					{ role: "user", content: imageContent },
				],
				250,
				2048,
			);
			timings.ai = performance.now() - aiStart;
			timings.total = performance.now() - startTime;

			const details = parseAiResponse(text, photoUrl, photoUrl);
			console.log(
				`[Photo Analysis] ${photoUrl} took ${timings.total.toFixed(0)}ms (AI: ${timings.ai.toFixed(0)}ms)`,
			);

			await this.persistAnalysisArtifacts({
				details,
				decodedUrl: photoUrl,
				parserName: "vision",
				image: photoUrl,
				initialContent: "[Image]",
				contentForAI: `[Image URL: ${photoUrl}]`,
				text,
				timings,
				baseUrl,
			});

			return details;
		} catch (error) {
			console.error(`Error during photo URL parsing for ${photoUrl}:`, error);
			return null;
		}
	}

	/**
	 * Fetches content from a URL, parses it using AI, and extracts event details.
	 * With `pastedText`, nothing is fetched: `url` is only the entry's identity,
	 * `postDate` resolves its relative dates and `pastedImage` is read with it.
	 */
	async parseEventDetails(
		url: string,
		visitorTimezone?: string,
		visitorLanguage?: string,
		baseUrl?: string,
		ctx?: ExecutionContext,
		pastedText?: string,
		postDate?: string,
		pastedImage?: string,
	) {
		const startTime = performance.now();
		const timings: Record<string, number> = {};

		const decodedUrl = decodeURIComponent(url);
		let image: string | undefined;

		try {
			const {
				parser,
				initialContent,
				contentForAI,
				imageUploadPromise,
				postDateHint,
				timezoneHint,
				image: initialImage,
			}: FetchResult = pastedText === undefined
				? await this.fetcher.fetchAndPrepareContent(
						decodedUrl,
						baseUrl,
						timings,
					)
				: {
						parser: null,
						initialContent: pastedText,
						contentForAI: pastedText.slice(0, this.maxContentLength),
						imageUploadPromise: Promise.resolve(null),
						postDateHint: postDate,
					};
			image = initialImage;
			// A post's details can be in its caption, its picture or both.
			const picture =
				pastedImage ??
				(parser instanceof InstagramParser ? initialImage : undefined);

			const text =
				initialContent === BOT_CHALLENGE_SENTINEL
					? null // No content to process — scraper was blocked
					: await this.runTextExtraction(
							contentForAI,
							visitorTimezone,
							visitorLanguage,
							postDateHint,
							timings,
							picture,
						);

			const r2Url = await imageUploadPromise;
			if (r2Url) image = r2Url;

			if (!text) return getFallback({ image });

			timings.total = performance.now() - startTime;
			console.log(
				`[Link Analysis] ${decodedUrl} took ${timings.total.toFixed(0)}ms (Fetch: ${timings.fetch?.toFixed(0)}ms, AI: ${timings.ai?.toFixed(0)}ms)`,
			);

			const details = parseAiResponse(text, image, decodedUrl);
			// The model may not see an explicit zone (e.g. a JSON-LD offset);
			// fall back to the deterministic hint from the source.
			if (!details.timezone && timezoneHint) details.timezone = timezoneHint;

			const artifacts = {
				details,
				decodedUrl,
				parserName: parser?.constructor.name,
				image,
				initialContent,
				contentForAI,
				text,
				timings,
				baseUrl,
			};
			if (ctx) ctx.waitUntil(this.persistAnalysisArtifacts(artifacts));
			else await this.persistAnalysisArtifacts(artifacts);

			return details;
		} catch (error) {
			console.error(`Error during event URL parsing for ${url}:`, error);
			return null;
		}
	}

	private async runTextExtraction(
		contentForAI: string,
		visitorTimezone: string | undefined,
		visitorLanguage: string | undefined,
		postDateHint: string | undefined,
		timings: Record<string, number>,
		picture?: string,
	): Promise<string | null> {
		const processedPrompt = this._preparePromptContext(
			visitorTimezone,
			visitorLanguage,
			postDateHint,
		);

		const aiStart = performance.now();
		const text = await this.callModel(
			picture ? this.visionClient : this.textClient,
			picture ? this.visionModel : this.textModel,
			[
				{ role: "system", content: processedPrompt },
				{
					role: "user",
					content: picture
						? [
								{ type: "text", text: contentForAI },
								{ type: "image_url", image_url: { url: picture } },
							]
						: contentForAI,
				},
			],
		).catch((err) => {
			console.error("AI text API error (after retries):", err);
			return null;
		});
		timings.ai = performance.now() - aiStart;
		return text;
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

			await this.debugLogger.updateDebugSession(debugUrl, {
				...baseDebugInfo,
				aiResponse: text,
				performance: timings,
				parsedResponse: details,
			});
		} catch (error) {
			console.warn("Non-critical analysis persistence failed:", error);
		}
	}

	/** Retrieve the requesting user's debug content; other owners get null. */
	async getDebugContent(filename: string): Promise<string | null> {
		return this.debugLogger.getContent(filename);
	}
}
