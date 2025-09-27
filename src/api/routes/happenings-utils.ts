import { isValidUrl } from "../../../common/utils/url-utils";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import type { EventParserService } from "../../services/ai";
import { ValidationError } from "../helpers";
import type { KVLinkService } from "../../services/links";

export interface UrlRequest {
	url?: string;
	dataUrl?: string;
	filename?: string;
	key?: string;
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
		console.error("Request body processing error during validation:", error);
		throw new ValidationError("Invalid request body", 400);
	}
};

async function checkPublicImageOnce(url: string): Promise<void> {
	const head = await fetch(url, { method: "HEAD" }).catch(() => null);
	if (head?.ok) return;

	const tiny = await fetch(url, {
		method: "GET",
		headers: { Range: "bytes=0-0", "Cache-Control": "no-cache" },
	}).catch(() => null);
	if (tiny?.ok) return;

	console.warn("Public image not yet available", {
		url,
		headStatus: head?.status ?? 0,
		getStatus: tiny?.status ?? 0,
	});
}

export const processSourceAndCreateEntry = async (
	request: Request,
	eventParser: EventParserService,
	links: KVLinkService,
	env: Env,
	sourceInput: SourceInput,
): Promise<LinkEntry> => {
	const visitorTimezone = request.headers.get("X-Client-Timezone") || undefined;
	const requestOrigin = new URL(request.url).origin;
	let details: EntryDetails | null = null;
	let entryPrimaryUrl: string;
	let isPhotoSource = false;

	switch (sourceInput.type) {
		case "r2Photo": {
			entryPrimaryUrl = `${requestOrigin}/images/${sourceInput.r2Key}`;
			const r2Filename = sourceInput.r2Key.substring(
				sourceInput.r2Key.lastIndexOf("/") + 1,
			);
			await checkPublicImageOnce(entryPrimaryUrl);
			details = await eventParser.parseEventDetailsFromPhotoUrl(
				entryPrimaryUrl,
				r2Filename,
				visitorTimezone,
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
				undefined,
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
			console.error("Unhandled sourceInput type:", unhandledSource);
			throw new Error("Invalid source input type for analysis.");
		}
	}

	if (!details) {
		console.error("Critical: Details object is null after processing.", {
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
