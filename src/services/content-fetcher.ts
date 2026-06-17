import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperTitle from "metascraper-title";
import type { EntryDetails } from "../../common/types";
import { NETWORK_CONSTANTS } from "../../common/constants";
import { isValidUrl } from "../../common/utils/url";
import { getMimeTypeExtension } from "../utils/url-server";
import { generateImageHash } from "../utils/helpers";
import { tryDiscoverAndStoreFavicon } from "../utils/helpers";
import { networkRequest } from "../utils/network";
import { ParserRegistry, type Parser } from "./parsers";
import {
	BOT_CHALLENGE_SENTINEL,
	isBotChallenge,
} from "./parsers/bot-challenge";
import { InstagramParser } from "./parsers/instagram";
import { findJsonLdByType, fromSchemaEvent } from "./parsers/utils";
import { cleanHtmlForAi } from "../utils/text";

export interface FetchResult {
	parser: any;
	initialContent: string | Record<string, any>;
	contentForAI: string;
	imageUploadPromise: Promise<string | null>;
	postDateHint?: string;
	image?: string;
}

interface ProcessResult {
	contentForAI: string;
	image?: string;
	imageUploadPromise: Promise<string | null>;
	postDateHint?: string;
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

/** Extract raw JSON-LD script blocks from HTML. */
const extractJsonLdScripts = (html: string): string =>
	(
		html.match(
			/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
		) || []
	)
		.map((s) => s.match(/>([\s\S]*?)<\/script>/)?.[1]?.trim() ?? "")
		.join("\n\n");

export class ContentFetcherService {
	constructor(
		private kv: KVNamespace,
		private imageBucket: R2Bucket,
		private publicWorkerUrl: string,
		private maxContentLength: number,
	) {
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	public getScraper() {
		return scraper;
	}

	public async persistInstagramImage(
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
				console.warn(`Failed to fetch Instagram image: ${response.status}`);
				return null;
			}

			const contentType = response.headers.get("Content-Type");
			const imageBuffer = await response.arrayBuffer();
			const shortHashHex = await generateImageHash(imageBuffer);
			const fileExtension = getMimeTypeExtension(contentType);
			const objectKey = `uploads/${shortHashHex}.${fileExtension}`;

			await this.imageBucket.put(objectKey, imageBuffer, {
				httpMetadata: {
					contentType: contentType || "application/octet-stream",
				},
				customMetadata: { filename: `${shortHashHex}.${fileExtension}` },
			});

			const domain = baseUrl
				? baseUrl.replace(/\/+$/, "")
				: this.publicWorkerUrl;
			return `${domain}/images/${objectKey}`;
		} catch (error) {
			console.error("Error persisting Instagram image:", error);
			return null;
		}
	}

	private resolveImage(
		imageUrl: string | undefined,
		parser: Parser | null,
		baseUrl: string | undefined,
	): { image?: string; imageUploadPromise: Promise<string | null> } {
		const cleaned = clean(imageUrl);
		if (!cleaned || !isValidUrl(cleaned)) return {};

		return {
			image: cleaned,
			imageUploadPromise:
				parser instanceof InstagramParser
					? this.persistInstagramImage(cleaned, baseUrl)
					: Promise.resolve(null),
		};
	}

	private async fetchContent(
		decodedUrl: string,
		parser: Parser | null,
	): Promise<{ content: string | Record<string, any>; type: "json" | "html" }> {
		if (parser?.fetchContent) {
			try {
				return await parser.fetchContent(decodedUrl);
			} catch (error) {
				console.warn("Parser fetch failed:", error);
			}
		}

		const response = await networkRequest(decodedUrl);
		const html = response.ok ? await response.text() : "";
		return !html || isBotChallenge(html)
			? { content: BOT_CHALLENGE_SENTINEL, type: "html" }
			: { content: html, type: "html" };
	}

	private processWithParser(
		parser: Parser,
		initialContent: string | Record<string, any>,
		contentType: "json" | "html",
		decodedUrl: string,
		baseUrl: string | undefined,
	): ProcessResult {
		const details = parser.parseContent(
			initialContent,
			contentType,
			decodedUrl,
		);
		const { image, imageUploadPromise } = this.resolveImage(
			details?.image,
			parser,
			baseUrl,
		);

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
			postDateHint: details?.startDate,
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

		const contentForAI =
			structured?.title && structured?.startDate
				? buildStructuredContent(structured)
				: `${metadata.title}\n${metadata.description}\n\n${extractJsonLdScripts(truncatedHtml)}\n\n${textContent}`.slice(
						0,
						this.maxContentLength,
					);

		return {
			contentForAI,
			image,
			imageUploadPromise,
			postDateHint: structured?.startDate,
		};
	}

	public async fetchAndPrepareContent(
		decodedUrl: string,
		baseUrl: string | undefined,
		timings: Record<string, number>,
	): Promise<FetchResult> {
		const parser = ParserRegistry.getParser(decodedUrl);

		const fetchStart = performance.now();
		const { content: initialContent, type: contentType } =
			await this.fetchContent(decodedUrl, parser);
		timings.fetch = performance.now() - fetchStart;

		const processStart = performance.now();
		tryDiscoverAndStoreFavicon(this.kv, decodedUrl, initialContent).catch(
			() => {},
		);

		const result = parser
			? this.processWithParser(
					parser,
					initialContent,
					contentType,
					decodedUrl,
					baseUrl,
				)
			: await this.processGeneric(initialContent, decodedUrl, baseUrl);

		timings.process = performance.now() - processStart;

		return { parser, initialContent, ...result };
	}
}
