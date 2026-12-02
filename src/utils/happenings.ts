import type { EntryDetails, LinkEntry } from "../../common/types";
import { RetriableError, retry } from "../../common/utils/retry";
import {
	getDomain,
	isDirectImageUrl,
	isValidUrl,
	TEXT_SOURCE_PREFIX,
} from "../../common/utils/url";
import { normalizeEventUrlFull } from "./url-server";
import type { EventParserService } from "../services/ai-orchestrator";
import type { D1LinkService } from "../services/links";
import { cacheDetails, getCachedDetails } from "../services/parse-cache";
import { ValidationError } from "../api/helpers";
import { Buffer } from "node:buffer";

export interface UrlRequest {
	url?: string;
	text?: string;
	dataUrl?: string;
	filename?: string;
	key?: string;
	palette?: string[];
	timezone?: string;
	language?: string;
}

export type SourceInput =
	| { type: "url"; url: string }
	| { type: "r2Photo"; r2Key: string; palette?: string[] }
	| { type: "directPhotoUrl"; photoUrl: string; filename?: string }
	| { type: "text"; text: string };

export const validateAddRequest = (body: UrlRequest): string => {
	try {
		if (!body.url) throw new ValidationError("URL is required", 400);

		const normalized = normalizeEventUrlFull(body.url);
		if (!normalized || !isValidUrl(normalized))
			throw new ValidationError("Invalid URL format", 400);

		if (normalized.includes("/api/happenings/analyze")) {
			throw new ValidationError("Cannot analyze an analysis endpoint.", 400);
		}
		return normalized;
	} catch (error) {
		if (error instanceof ValidationError) throw error;
		console.warn("Request body processing error during validation:", error);
		throw new ValidationError("Invalid request body", 400);
	}
};

export const toSourceInput = (body: UrlRequest): SourceInput => {
	if (body.text !== undefined) {
		const text = String(body.text).trim();
		if (!text) throw new ValidationError("Text is required", 400);
		return { type: "text", text };
	}
	const url = validateAddRequest(body);
	return isDirectImageUrl(url)
		? { type: "directPhotoUrl", photoUrl: url }
		: { type: "url", url };
};

/** Content-hash identity, so re-pasting the same text dedupes. */
const textSourceUrl = async (text: string) =>
	TEXT_SOURCE_PREFIX +
	Buffer.from(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
	)
		.toString("hex")
		.slice(0, 32);

export const processSourceAndCreateEntry = async (
	eventParser: EventParserService,
	links: D1LinkService,
	env: Env,
	sourceInput: SourceInput,
	requestOrigin: string,
	visitorTimezone?: string,
	visitorLanguage?: string,
	ctx?: ExecutionContext,
): Promise<LinkEntry> => {
	let details: EntryDetails | null = null;
	let entryPrimaryUrl: string;
	// Photos and text have canonical identities (image URL, content hash); only page URLs are normalized.
	const isPhotoSource =
		sourceInput.type === "r2Photo" || sourceInput.type === "directPhotoUrl";
	const isPageUrl = sourceInput.type === "url";
	// Cached before this user's timezone is filled in, so others get their own.
	const remember = (url: string, parsed: EntryDetails | null) => {
		const write = cacheDetails(env.HAPPENINGS, url, parsed);
		return ctx ? (ctx.waitUntil(write), undefined) : write;
	};

	switch (sourceInput.type) {
		case "r2Photo": {
			const workerUrl = env.PUBLIC_WORKER_URL?.trim();
			const isLocalDev = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(
				requestOrigin,
			);
			const resolvedBaseUrl =
				isLocalDev || !workerUrl
					? requestOrigin
					: workerUrl.replace(/\/+$/, "");

			entryPrimaryUrl = `${resolvedBaseUrl}/images/${sourceInput.r2Key}`;
			let base64Data: string | undefined;

			const head = await retry(async () => {
				const h = await env.IMAGE_BUCKET.head(sourceInput.r2Key).catch(
					() => null,
				);
				if (!h) throw new RetriableError("Image not yet available");
				return h;
			}).catch((err) => {
				console.error("Failed to verify R2 object availability", err);
				throw new ValidationError("Public image is not available", 504);
			});

			// Base64 data URIs are the most portable image format for vision models
			// (many won't fetch external URLs); encode server-side in every environment.
			const object = await env.IMAGE_BUCKET.get(sourceInput.r2Key);
			if (object) {
				const buffer = await object.arrayBuffer();
				const contentType = head?.httpMetadata?.contentType || "image/jpeg";
				base64Data = `data:${contentType};base64,${Buffer.from(buffer).toString("base64")}`;
			}

			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
				base64Data,
				requestOrigin,
			);

			// Keep the photo when analysis fails — deleting it would turn transient
			// AI failures into permanent data loss and prevent retries.
			break;
		}

		case "directPhotoUrl": {
			entryPrimaryUrl = sourceInput.photoUrl;
			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
				undefined,
				requestOrigin,
			);
			break;
		}

		case "url": {
			entryPrimaryUrl = sourceInput.url;
			details = await getCachedDetails(env.HAPPENINGS, entryPrimaryUrl);
			if (details) break;
			details = await eventParser.parseEventDetails(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
				requestOrigin,
				ctx,
			);
			await remember(entryPrimaryUrl, details);
			break;
		}

		case "text": {
			entryPrimaryUrl = await textSourceUrl(sourceInput.text);
			details = await getCachedDetails(env.HAPPENINGS, entryPrimaryUrl);
			if (details) break;
			details = await eventParser.parseEventDetails(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
				requestOrigin,
				ctx,
				sourceInput.text,
			);
			await remember(entryPrimaryUrl, details);
			break;
		}

		default: {
			const unhandledSource: never = sourceInput;
			console.warn("Unhandled sourceInput type:", unhandledSource);
			throw new Error("Invalid source input type for analysis.");
		}
	}

	if (!details) {
		console.warn("Analysis failed", { sourceInput, entryPrimaryUrl });
		throw new ValidationError("Failed to analyze details sufficiently", 422);
	}

	if (isPhotoSource) {
		details.url = entryPrimaryUrl;
		details.image = entryPrimaryUrl;
		if (sourceInput.type === "r2Photo" && sourceInput.palette)
			details.palette = sourceInput.palette;
	}

	details.timezone ||= visitorTimezone;
	details.url ||= entryPrimaryUrl;

	const domain = getDomain(entryPrimaryUrl);
	if (domain && ctx) {
		ctx.waitUntil(
			fetch(
				`${requestOrigin}/api/favicon?domain=${encodeURIComponent(domain)}`,
			).catch((err) => console.warn("Favicon pre-warm failed:", err)),
		);
	}

	return links.addLink(entryPrimaryUrl, details, !isPageUrl);
};
