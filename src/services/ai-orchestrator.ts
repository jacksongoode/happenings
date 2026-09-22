import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import type { EntryDetails } from "../../common/types";
import { RetriableError, retry } from "../../common/utils/retry";
import { isValidUrl } from "../../common/utils/url";
import { resolveTimezone } from "../utils/datetime-server";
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
	) {
		this.debugLogger = new DebugLogger(this.kv);
		// Remove trailing slash if present
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	private async callVision(messages: any, retryDelayMs = 250): Promise<string> {
		return retry(
			async () => {
				try {
					const c = await this.visionClient.chat.completions.create({
						model: this.visionModel,
						messages: messages as any,
						temperature: 0.1,
						max_tokens: 2048,
						// JSON mode (response_format) is unreliable across providers —
						// some models emit empty or degenerate output under it. Loose
						// JSON is repaired downstream by parseAiResponse/jsonrepair.
					});
					const text = c.choices[0]?.message?.content;
					if (!text) throw new RetriableError("No content in vision response");
					return text;
				} catch (err) {
					console.warn("Vision API error, retrying...", err);
					throw new RetriableError("Vision API error");
				}
			},
			this.retryCount,
			retryDelayMs,
		);
	}

	private _preparePromptContext(
		promptTemplate: string,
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

		let processedPrompt = promptTemplate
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
				eventPhotoPromptTemplate,
				visitorTimezone,
				visitorLanguage,
			);
			timings.process = performance.now() - processStart;

			const aiStart = performance.now();
			const text = await this.callVision([
				{ role: "system", content: processedPrompt },
				{
					role: "user",
					content: [
						{
							type: "text",
							text: "Extract event details from the following image. Provide the response strictly as JSON.",
						},
						{ type: "image_url", image_url: { url: base64Data || photoUrl } },
					],
				},
			]);
			timings.ai = performance.now() - aiStart;
			timings.total = performance.now() - startTime;

			const details = parseAiResponse(text, photoUrl, photoUrl);
			console.log(
				`[Photo Analysis] ${photoUrl} took ${timings.total.toFixed(0)}ms (AI: ${timings.ai.toFixed(0)}ms)`,
			);

			await this.persistAnalysisArtifacts({
				cacheKey: `analysis:photo:${photoUrl}`,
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
				initialContent === BOT_CHALLENGE_SENTINEL
					? null // No content to process — scraper was blocked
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
			return null;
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
