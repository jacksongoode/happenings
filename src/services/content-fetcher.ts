import type { R2Bucket } from "@cloudflare/workers-types";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperTitle from "metascraper-title";
import type { EntryDetails } from "../../common/types";
import { NETWORK_CONSTANTS } from "../../common/constants";
import { isValidUrl } from "../../common/utils/url";
import { storeImage } from "../utils/helpers";
import { networkRequest, relayFetch } from "../utils/network";
import { errorMessage, track } from "./metrics";
import { ParserRegistry, type Parser } from "./parsers";
import {
	BOT_CHALLENGE_SENTINEL,
	isBotChallenge,
} from "./parsers/bot-challenge";
import { InstagramParser } from "./parsers/instagram";
import {
	extractJsonLd,
	findHydratedEvent,
	findJsonLdByType,
	fromSchemaEvent,
} from "./parsers/utils";
import { cleanHtmlForAi } from "../utils/text";

export interface FetchResult {
	parser: any;
	initialContent: string | Record<string, any>;
	contentForAI: string;
	imageUploadPromise: Promise<string | null>;
	iconUploadPromise?: Promise<string | null>;
	postDateHint?: string;
	timezoneHint?: string;
	oneDay?: boolean;
	image?: string;
}

interface ProcessResult {
	contentForAI: string;
	image?: string;
	imageUploadPromise: Promise<string | null>;
	iconUploadPromise?: Promise<string | null>;
	postDateHint?: string;
	timezoneHint?: string;
	oneDay?: boolean;
}

const scraper = metascraper([
	metascraperTitle(),
	metascraperDescription(),
	metascraperImage(),
]);

const clean = (v: unknown): string | undefined =>
	typeof v === "string" && v.trim() ? v : undefined;

/** Build structured JSON content for AI from parsed event details. */
const buildStructuredContent = (d: EntryDetails): string =>
	JSON.stringify(
		{
			title: d.title,
			description: d.description,
			startDate: d.startDate,
			endDate: d.endDate,
			startTime: d.startTime,
			endTime: d.endTime,
			location_title: d.location_title,
			location: d.location,
			organizer: d.organizer,
			price: d.price,
		},
		null,
		2,
	);

export class ContentFetcherService {
	constructor(
		private imageBucket: R2Bucket,
		private publicWorkerUrl: string,
		private maxContentLength: number,
		private relayApiKey?: string,
	) {
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	public getScraper() {
		return scraper;
	}

	public async persistImage(
		imageUrl: string,
		baseUrl?: string,
	): Promise<string | null> {
		if (!imageUrl) return null;

		try {
			const response = await networkRequest(imageUrl, {
				headers: {
					Accept:
						"image/avif,image/jxl,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5",
					"Sec-Fetch-Dest": "image",
					"Sec-Fetch-Mode": "no-cors",
					"Sec-Fetch-Site": "cross-site",
				},
			});

			if (!response.ok) {
				track("image.persist", {
					ok: false,
					detail: { url: imageUrl, status: response.status },
				});
				return null;
			}

			const key = await storeImage(
				this.imageBucket,
				await response.arrayBuffer(),
				response.headers.get("Content-Type"),
			);

			const domain = baseUrl
				? baseUrl.replace(/\/+$/, "")
				: this.publicWorkerUrl;
			return `${domain}/images/${key}`;
		} catch (error) {
			track("image.persist", {
				ok: false,
				detail: { url: imageUrl, error: errorMessage(error) },
			});
			return null;
		}
	}

	private resolveImage(
		imageUrl: string | undefined,
		parser: Parser | null,
		baseUrl: string | undefined,
	): { image?: string; imageUploadPromise: Promise<string | null> } {
		const cleaned = clean(imageUrl);
		if (!cleaned || !isValidUrl(cleaned)) {
			return { imageUploadPromise: Promise.resolve(null) };
		}

		return {
			image: cleaned,
			imageUploadPromise:
				parser instanceof InstagramParser
					? this.persistImage(cleaned, baseUrl)
					: Promise.resolve(null),
		};
	}

	private async fetchContent(
		decodedUrl: string,
		parser: Parser | null,
	): Promise<{ content: string | Record<string, any> }> {
		if (parser?.fetchContent) {
			try {
				return await parser.fetchContent(decodedUrl, this.relayApiKey);
			} catch (error) {
				console.warn("Parser fetch failed:", error);
			}
		}

		const response = await networkRequest(decodedUrl).catch(() => null);
		let html = response?.ok ? await response.text() : "";
		// Blocked, rate-limited (shared Workers egress) or down: relay it. 404 is final.
		if (response?.status !== 404 && (!html || isBotChallenge(html)))
			html = await relayFetch(decodedUrl, this.relayApiKey);
		return !html || isBotChallenge(html)
			? { content: BOT_CHALLENGE_SENTINEL }
			: { content: html };
	}

	private processWithParser(
		parser: Parser,
		initialContent: string | Record<string, any>,
		decodedUrl: string,
		baseUrl: string | undefined,
	): ProcessResult {
		const details = parser.parseContent(initialContent, decodedUrl);
		const { image, imageUploadPromise } = this.resolveImage(
			details?.image,
			parser,
			baseUrl,
		);
		const icon = details?.icon;

		return {
			contentForAI: JSON.stringify(
				{
					_type: parser.constructor.name.replace("Parser", "").toLowerCase(),
					...details,
				},
				null,
				2,
			),
			image,
			imageUploadPromise,
			iconUploadPromise: icon ? this.persistImage(icon, baseUrl) : undefined,
			postDateHint: details?.startDate,
			timezoneHint: details?.timezone,
			oneDay: !!details?.endDate && details.endDate === details.startDate,
		};
	}

	private async processGeneric(
		initialContent: string | Record<string, any>,
		decodedUrl: string,
		baseUrl: string | undefined,
	): Promise<ProcessResult> {
		const htmlContent =
			typeof initialContent === "string"
				? initialContent
				: JSON.stringify(initialContent);

		const truncatedHtml = htmlContent.slice(
			0,
			NETWORK_CONSTANTS.MAX_PROCESSING_HTML_CHARS,
		);

		const [metadata, textContent] = await Promise.all([
			scraper({ url: decodedUrl, html: truncatedHtml }),
			Promise.resolve().then(() => cleanHtmlForAi(truncatedHtml)),
		]);

		const structured = fromSchemaEvent(
			findJsonLdByType(truncatedHtml, "Event"),
		);
		const { image, imageUploadPromise } = this.resolveImage(
			structured?.image ?? metadata.image,
			null,
			baseUrl,
		);

		// Hydration data often carries what JSON-LD and rendered text lack.
		const hydrated = findHydratedEvent(truncatedHtml);
		const extra = hydrated ? `\n\n${JSON.stringify(hydrated)}` : "";
		const contentForAI = (
			structured?.title && structured?.startDate
				? buildStructuredContent(structured) + extra
				: `${metadata.title}\n${metadata.description}${extra}\n\n${JSON.stringify(
						extractJsonLd(truncatedHtml),
					)}\n\n${textContent}`
		).slice(0, this.maxContentLength);

		return {
			contentForAI,
			image,
			imageUploadPromise,
			postDateHint: structured?.startDate,
			timezoneHint: structured?.timezone,
			oneDay:
				!!structured?.endDate && structured.endDate === structured.startDate,
		};
	}

	public async fetchAndPrepareContent(
		decodedUrl: string,
		baseUrl: string | undefined,
		timings: Record<string, number>,
	): Promise<FetchResult> {
		const parser = ParserRegistry.getParser(decodedUrl);

		const fetchStart = performance.now();
		const { content: initialContent } = await this.fetchContent(
			decodedUrl,
			parser,
		);
		timings.fetch = performance.now() - fetchStart;

		const processStart = performance.now();

		const result = parser
			? this.processWithParser(parser, initialContent, decodedUrl, baseUrl)
			: await this.processGeneric(initialContent, decodedUrl, baseUrl);

		timings.process = performance.now() - processStart;

		return { parser, initialContent, ...result };
	}
}
