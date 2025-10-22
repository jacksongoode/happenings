import type { EntryDetails, LinkEntry } from "../../../common/types";
import { RetriableError, retry } from "../../../common/utils/retry-utils";
import { isValidUrl } from "../../../common/utils/url-utils";
import type { EventParserService } from "../../services/ai";
import type { KVLinkService } from "../../services/links";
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

export const validateAddRequest = async (request: Request): Promise<string> => {
	try {
		const body = (await request.json()) as UrlRequest;
		if (!body.url) throw new ValidationError("URL is required", 400);

		const decodedUrl = decodeURIComponent(body.url);
		if (!isValidUrl(decodedUrl))
			throw new ValidationError("Invalid URL format", 400);
		return decodedUrl;
	} catch (error) {
		if (error instanceof ValidationError) throw error;
		console.warn("Request body processing error during validation:", error);
		throw new ValidationError("Invalid request body", 400);
	}
};

export const processSourceAndCreateEntry = async (
	request: Request,
	eventParser: EventParserService,
	links: KVLinkService,
	env: Env,
	sourceInput: SourceInput,
): Promise<LinkEntry> => {
	const { timezone, language } = (await request.json()) as {
		timezone?: string;
		language?: string;
	};
	const visitorTimezone = timezone || request.headers.get("X-Client-Timezone") || undefined;
	const visitorLanguage = language || undefined;
	const requestOrigin = new URL(request.url).origin;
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
			const baseName = (key: string) => key.substring(key.lastIndexOf("/") + 1);
			const ensureR2Available = async (key: string) =>
				retry(async () => {
					const head = await env.IMAGE_BUCKET.head(key).catch(() => null);
					if (!head) throw new RetriableError("Image not yet available");
				});

			entryPrimaryUrl = `${publicBaseUrl()}/images/${sourceInput.r2Key}`;
			const r2Filename = baseName(sourceInput.r2Key);
			await ensureR2Available(sourceInput.r2Key).catch((err) => {
				console.error("Failed to verify R2 object availability", err);
				throw new ValidationError("Public image is not available", 504);
			});
			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				r2Filename,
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
			const directPhotoFilename =
				sourceInput.filename ||
				entryPrimaryUrl.substring(entryPrimaryUrl.lastIndexOf("/") + 1);
			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				directPhotoFilename,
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
	const newEntry = await links.addLink(entryPrimaryUrl, details);
	return newEntry;
};
