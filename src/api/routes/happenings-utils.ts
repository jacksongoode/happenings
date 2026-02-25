import type { EntryDetails, LinkEntry } from "../../../common/types";
import { RetriableError, retry } from "../../../common/utils/retry-utils";
import {
	getDomain,
	isValidUrl,
	normalizeEventUrl,
} from "../../../common/utils/url-utils";
import type { EventParserService } from "../../services/ai";
import type { D1LinkService } from "../../services/links";
import { ValidationError } from "../helpers";

export interface UrlRequest {
	url?: string;
	dataUrl?: string;
	filename?: string;
	key?: string;
	timezone?: string;
	language?: string;
}

export type SourceInput =
	| { type: "url"; url: string }
	| { type: "r2Photo"; r2Key: string }
	| { type: "directPhotoUrl"; photoUrl: string; filename?: string };

export const validateAddRequest = (body: UrlRequest): string => {
	try {
		if (!body.url) throw new ValidationError("URL is required", 400);

		const normalized = normalizeEventUrl(body.url);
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
			// Small helpers for clarity
			const publicBaseUrl = () => {
				const u = env.PUBLIC_WORKER_URL?.trim();
				return u && u.length > 0 ? u.replace(/\/+$/, "") : requestOrigin;
			};
			const ensureR2Available = async (key: string) =>
				retry(async () => {
					const head = await env.IMAGE_BUCKET.head(key).catch(() => null);
					if (!head) throw new RetriableError("Image not yet available");
				});

			entryPrimaryUrl = `${publicBaseUrl()}/images/${sourceInput.r2Key}`;
			await ensureR2Available(sourceInput.r2Key).catch((err) => {
				console.error("Failed to verify R2 object availability", err);
				throw new ValidationError("Public image is not available", 504);
			});
			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
			);

			if (!details) {
				console.warn("R2 Photo analysis failed", {
					r2Key: sourceInput.r2Key,
					url: entryPrimaryUrl,
				});
				await env.IMAGE_BUCKET.delete(sourceInput.r2Key);
				throw new ValidationError(
					"Failed to analyze R2 photo details sufficiently",
					422,
				);
			}

			isPhotoSource = true;
			break;
		}

		case "directPhotoUrl": {
			entryPrimaryUrl = sourceInput.photoUrl;
			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				visitorTimezone,
				visitorLanguage,
			);

			if (!details) {
				console.warn("Direct photo URL analysis failed", {
					url: entryPrimaryUrl,
					filenameProvided: !!sourceInput.filename,
				});
				throw new ValidationError(
					"Failed to analyze direct photo URL details sufficiently",
					422,
				);
			}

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

			if (!details) {
				console.warn("URL analysis failed", { url: entryPrimaryUrl });
				throw new ValidationError(
					"Failed to analyze URL details sufficiently",
					422,
				);
			}

			break;
		}

		default: {
			const unhandledSource: never = sourceInput;
			console.warn("Unhandled sourceInput type:", unhandledSource);
			throw new Error("Invalid source input type for analysis.");
		}
	}

	if (!details) {
		console.warn("Critical: Details object is null after processing.", {
			sourceInput,
			entryPrimaryUrl,
		});
		throw new ValidationError(
			"Analysis resulted in no details due to an unexpected internal state.",
			500,
		);
	}

	if (isPhotoSource) {
		details.url = entryPrimaryUrl;
		details.previewThumbnail = entryPrimaryUrl;
		details.image = entryPrimaryUrl;
	}

	details.timezone = details.timezone || visitorTimezone;
	details.url = details.url || entryPrimaryUrl;

	// Robust Favicon Pre-warm: Fetch our own favicon proxy to populate Cloudflare Cache
	const domain = getDomain(entryPrimaryUrl);
	if (domain && ctx) {
		const faviconProxyUrl = `${requestOrigin}/api/favicon?domain=${encodeURIComponent(domain)}`;
		ctx.waitUntil(
			fetch(faviconProxyUrl).catch((err) =>
				console.warn("Favicon pre-warm failed:", err),
			),
		);
	}

	const newEntry = await links.addLink(entryPrimaryUrl, details);
	return newEntry;
};
