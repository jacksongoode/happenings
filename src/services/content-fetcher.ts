import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperTitle from "metascraper-title";
import { NETWORK_CONSTANTS } from "../../common/constants";
import { isValidUrl } from "../../common/utils/url";
import { getMimeTypeExtension } from "../utils/url-server";
import { generateImageHash } from "../utils/helpers";
import { tryDiscoverAndStoreFavicon } from "../utils/helpers";
import { networkRequest } from "../utils/network";
import { ParserRegistry } from "./parsers";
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

const scraper = metascraper([
	metascraperTitle(),
	metascraperDescription(),
	metascraperImage(),
]);

/** Normalizes optional string fields to `undefined` if null/empty/whitespace. */
const clean = (v: string | null | undefined): string | undefined =>
	v?.trim() ? v : undefined;

export class ContentFetcherService {
	constructor(
		private kv: KVNamespace,
		private imageBucket: R2Bucket,
		private publicWorkerUrl: string,
		private maxContentLength: number,
	) {
		// Remove trailing slash if present
		this.publicWorkerUrl = this.publicWorkerUrl.replace(/\/+$/, "");
	}

	public getScraper() {
		return scraper;
	}

	/**
	 * Downloads an image from Instagram using specific headers to avoid 403s,
	 * saves it to R2, and returns the public R2 URL.
	 */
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

	public async fetchAndPrepareContent(
		decodedUrl: string,
		baseUrl: string | undefined,
		timings: Record<string, number>,
	): Promise<FetchResult> {
		let initialContent: string | Record<string, any> = "";
		let contentType: "json" | "html" = "html";

		const fetchStart = performance.now();
		const parser = ParserRegistry.getParser(decodedUrl);

		if (parser?.fetchContent) {
			try {
				const result = await parser.fetchContent(decodedUrl);
				initialContent = result.content;
				contentType = result.type;
			} catch (error) {
				console.warn("Parser fetch failed:", error);
			}
		}

		if (!initialContent) {
			const response = await networkRequest(decodedUrl);
			initialContent = await response.text();
			contentType = "html";
		}
		timings.fetch = performance.now() - fetchStart;

		const processStart = performance.now();
		let contentForAI: string;
		let imageUploadPromise: Promise<string | null> = Promise.resolve(null);
		let postDateHint: string | undefined;
		let image: string | undefined;

		tryDiscoverAndStoreFavicon(this.kv, decodedUrl, initialContent).catch(
			() => {},
		);

		if (parser) {
			const details = parser.parseContent(
				initialContent,
				contentType,
				decodedUrl,
			);
			const imageUrl = clean(details?.image);

			if (imageUrl && isValidUrl(imageUrl)) {
				if (parser instanceof InstagramParser) {
					imageUploadPromise = this.persistInstagramImage(imageUrl, baseUrl);
				}
				image = imageUrl;
			}
			postDateHint = details?.startDate;

			contentForAI = JSON.stringify(
				{
					_type: parser.constructor.name.replace("Parser", "").toLowerCase(),
					...details,
				},
				null,
				2,
			);
		} else {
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
			image = clean(structured?.image ?? metadata.image);
			postDateHint = structured?.startDate;

			if (structured?.title && structured?.startDate) {
				contentForAI = JSON.stringify(
					{
						title: structured.title,
						description: structured.description,
						startDate: structured.startDate,
						endDate: structured.endDate,
						startTime: structured.startTime,
						endTime: structured.endTime,
						location_title: structured.location_title,
						location: structured.location,
						organizer: structured.organizer,
						price: structured.price,
					},
					null,
					2,
				);
			} else {
				const jsonLdScripts =
					truncatedHtml.match(
						/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
					) || [];
				const jsonLdContent = jsonLdScripts
					.map((script) => {
						const match = script.match(/>([\s\S]*?)<\/script>/);
						return match ? match[1].trim() : "";
					})
					.join("\n\n");

				contentForAI =
					`${metadata.title}\n${metadata.description}\n\n${jsonLdContent}\n\n${textContent}`.slice(
						0,
						this.maxContentLength,
					);
			}
		}

		timings.process = performance.now() - processStart;

		return {
			parser,
			initialContent,
			contentForAI,
			imageUploadPromise,
			postDateHint,
			image,
		};
	}
}
