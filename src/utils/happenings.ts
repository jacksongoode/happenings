import type { EntryDetails, LinkEntry } from "../../common/types";
import { RetriableError, retry } from "../../common/utils/retry";
import { getDomain, isValidUrl } from "../../common/utils/url";
import { normalizeEventUrlFull } from "./url-server";
import type { EventParserService } from "../services/ai-orchestrator";
import type { D1LinkService } from "../services/links";
import { ValidationError } from "../api/helpers";
import { Buffer } from "node:buffer";

export interface UrlRequest {
	url?: string;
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
	| { type: "directPhotoUrl"; photoUrl: string; filename?: string };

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
	let isPhotoSource = false;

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

			isPhotoSource = true;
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
			isPhotoSource = true;
			break;
		}

		case "url": {
			entryPrimaryUrl = sourceInput.url;
			details = await eventParser.parseEventDetails(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
				requestOrigin,
				ctx,
			);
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

	return links.addLink(entryPrimaryUrl, details, isPhotoSource);
};
