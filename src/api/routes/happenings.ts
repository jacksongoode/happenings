import type { LinkEntry } from "../../../common/types";
import {
	getMimeTypeExtension,
	isDirectImageUrl,
} from "../../../common/utils/url-utils";
import type { EventParserService } from "../../services/ai";
import type { KVLinkService } from "../../services/links";
import type { ServerUser } from "../../utils/auth-utils";
import {
	createErrorResponse,
	createResponse,
	createSuccessResponse,
	jsonResponse,
	ValidationError,
} from "../helpers";
import type { Router } from "../router";
import {
	processSourceAndCreateEntry,
	type SourceInput,
	type UrlRequest,
	validateAddRequest,
} from "./happenings-utils";

interface BatchDeleteRequest {
	ids: string[];
}

interface UpdateRequest {
	updates: Partial<LinkEntry["details"]>;
}

interface HappeningsRouteDeps {
	router: Router;
	env: Env;
	linksService: KVLinkService;
	eventParser: EventParserService;
}

const createCacheHeaders = () => ({
	"Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
	Pragma: "no-cache",
	Expires: "0",
	"Surrogate-Control": "no-store",
});

const handleCommonErrors = (error: unknown, defaultMessage: string) => {
	const errorMessage = error instanceof Error ? error.message : String(error);
	if (error instanceof ValidationError) {
		return jsonResponse(createErrorResponse(errorMessage, error, error.status));
	}
	if (errorMessage === "Link already exists") {
		return jsonResponse(
			createErrorResponse(
				"This content appears to be a duplicate or already exists.",
				error,
				409,
			),
		);
	}
	return jsonResponse(createErrorResponse(defaultMessage, error));
};

async function getRequestMetadata(request: Request) {
	const body = (await request.json()) as UrlRequest;
	const { timezone, language } = body;
	const visitorTimezone =
		timezone || request.headers.get("X-Client-Timezone") || undefined;
	const visitorLanguage = language || undefined;
	const requestOrigin = new URL(request.url).origin;
	return { body, visitorTimezone, visitorLanguage, requestOrigin };
}

export const registerHappeningsRoutes = ({
	router,
	env,
	linksService,
	eventParser,
}: HappeningsRouteDeps) => {
	router.add(
		"GET",
		"/api/happenings",
		async () => {
			const cacheHeaders = createCacheHeaders();
			try {
				const entries: LinkEntry[] = await linksService.getLinks();
				return jsonResponse(createSuccessResponse(entries), {
					headers: cacheHeaders,
				});
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to fetch events", error),
					{ headers: cacheHeaders },
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/upload-image",
		async (request, currentEnv) => {
			try {
				if (!request.body) {
					return jsonResponse(
						createErrorResponse(
							"Missing image data in request body",
							null,
							400,
						),
					);
				}

				const contentType = request.headers.get("Content-Type");
				const fileExtension = getMimeTypeExtension(contentType);
				const imageBuffer = await request.arrayBuffer();

				const hashBuffer = await crypto.subtle.digest("MD5", imageBuffer);
				const hashArray = Array.from(new Uint8Array(hashBuffer));
				const fullHashHex = hashArray
					.map((b) => b.toString(16).padStart(2, "0"))
					.join("");
				const shortHashHex = fullHashHex.substring(0, 16);

				const hashBasedFilename = `${shortHashHex}.${fileExtension}`;
				const objectKey = `uploads/${hashBasedFilename}`;

				await currentEnv.IMAGE_BUCKET.put(objectKey, imageBuffer, {
					httpMetadata: {
						contentType: contentType || "application/octet-stream",
					},
					customMetadata: { filename: hashBasedFilename },
				});

				return jsonResponse(createSuccessResponse({ key: objectKey }), {
					status: 201,
				});
			} catch (error: unknown) {
				console.error("Upload image failed.", error);
				return jsonResponse(
					createErrorResponse("Failed to upload image", error),
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/analyze-photo",
		async (request, currentEnv) => {
			try {
				const { body, visitorTimezone, visitorLanguage, requestOrigin } =
					await getRequestMetadata(request);
				const { key } = body;

				if (!key) {
					return jsonResponse(
						createErrorResponse("Missing R2 object key", null, 400),
					);
				}

				const newEntry = await processSourceAndCreateEntry(
					eventParser,
					linksService,
					currentEnv,
					{ type: "r2Photo", r2Key: key },
					requestOrigin,
					visitorTimezone,
					visitorLanguage,
				);
				return jsonResponse(createSuccessResponse(newEntry), {
					status: 201,
				});
			} catch (error) {
				return handleCommonErrors(
					error,
					"R2 Photo analysis or event creation failed",
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/analyze",
		async (request) => {
			try {
				const { body, visitorTimezone, visitorLanguage, requestOrigin } =
					await getRequestMetadata(request);
				const validatedUrl = validateAddRequest(body);

				const sourceInput: SourceInput = isDirectImageUrl(validatedUrl)
					? { type: "directPhotoUrl", photoUrl: validatedUrl }
					: { type: "url", url: validatedUrl };

				const newEntry = await processSourceAndCreateEntry(
					eventParser,
					linksService,
					env,
					sourceInput,
					requestOrigin,
					visitorTimezone,
					visitorLanguage,
				);
				return jsonResponse(createSuccessResponse(newEntry), {
					status: 201,
				});
			} catch (error) {
				return handleCommonErrors(error, "Analysis or event creation failed");
			}
		},
		true,
	);

	router.add(
		"DELETE",
		"/api/happenings",
		async (request: Request) => {
			try {
				const body = (await request.json()) as BatchDeleteRequest;
				const ids = body.ids;

				if (!ids || !Array.isArray(ids) || ids.length === 0) {
					return jsonResponse(
						createErrorResponse(
							"Missing or invalid IDs array in request body",
							null,
							400,
						),
					);
				}

				await linksService.deleteLinks(ids);
				return createResponse(null, 204, undefined);
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to delete happenings", error),
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/clear",
		async () => {
			try {
				await linksService.clearAll();
				return createResponse(null, 204, undefined);
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to clear events", error),
				);
			}
		},
		true,
	);

	router.add(
		"PATCH",
		"/api/happenings/:id",
		async (
			request: Request,
			_env: Env,
			_user: ServerUser,
			params: { id?: string } | undefined,
		) => {
			const id = params?.id;
			if (!id) {
				return jsonResponse(
					createErrorResponse("Missing happening ID", null, 400),
				);
			}

			try {
				const body = (await request.json()) as UpdateRequest;
				if (!body.updates) {
					return jsonResponse(
						createErrorResponse("Missing updates payload", null, 400),
					);
				}

				const updatedEntry = await linksService.updateLinkDetails(
					id,
					body.updates,
				);
				return jsonResponse(createSuccessResponse(updatedEntry));
			} catch (error) {
				const errorMessage =
					error instanceof Error ? error.message : String(error);
				const status = errorMessage.includes("not found") ? 404 : 500;
				const message = errorMessage.includes("not found")
					? "Event not found"
					: "Failed to update event";
				return jsonResponse(createErrorResponse(message, error, status));
			}
		},
		true,
	);
};
