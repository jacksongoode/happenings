import type { Hono } from "hono";
import type { LinkEntry } from "../../../common/types";
import {
	getMimeTypeExtension,
	isDirectImageUrl,
} from "../../../common/utils/url-utils";
import { D1LinkService } from "../../services/links";
import type { ServerUser } from "../../utils/auth-utils";
import { generateImageHash } from "../../utils/crypto-utils";
import {
	createErrorResponse,
	createSuccessResponse,
	ValidationError,
} from "../helpers";
import {
	processSourceAndCreateEntry,
	type SourceInput,
	type UrlRequest,
	validateAddRequest,
} from "./happenings-utils";

const createCacheHeaders = () => ({
	"Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
	Pragma: "no-cache",
	Expires: "0",
	"Surrogate-Control": "no-store",
});

const handleCommonErrors = (c: any, error: unknown, defaultMessage: string) => {
	const errorMessage = error instanceof Error ? error.message : String(error);
	if (error instanceof ValidationError) {
		return c.json(
			createErrorResponse(errorMessage, error, error.status),
			error.status,
		);
	}
	if (errorMessage === "Link already exists") {
		return c.json(
			createErrorResponse(
				"This content appears to be a duplicate or already exists.",
				error,
				409,
			),
			409,
		);
	}
	if (errorMessage.toLowerCase().includes("not found")) {
		return c.json(createErrorResponse(errorMessage, error, 404), 404);
	}
	return c.json(createErrorResponse(defaultMessage, error), 500);
};

export const registerHappeningsRoutes = (
	api: Hono<{ Bindings: Env; Variables: { user: ServerUser } }>,
) => {
	api.get("/happenings", async (c) => {
		const user = c.get("user");
		try {
			const linksService = D1LinkService.create(c.env, user);
			const entries: LinkEntry[] = await linksService.getLinks();
			return c.json(createSuccessResponse(entries), 200, createCacheHeaders());
		} catch (error) {
			return handleCommonErrors(c, error, "Failed to fetch events");
		}
	});

	api.post("/happenings/upload-image", async (c) => {
		try {
			const contentType = c.req.header("Content-Type");
			const fileExtension = getMimeTypeExtension(contentType);
			const imageBuffer = await c.req.arrayBuffer();

			if (!imageBuffer || imageBuffer.byteLength === 0) {
				return c.json(
					createErrorResponse("Missing image data in request body", null, 400),
					400,
				);
			}

			const shortHashHex = await generateImageHash(imageBuffer);
			const hashBasedFilename = `${shortHashHex}.${fileExtension}`;
			const objectKey = `uploads/${hashBasedFilename}`;

			await c.env.IMAGE_BUCKET.put(objectKey, imageBuffer, {
				httpMetadata: {
					contentType: contentType || "application/octet-stream",
				},
				customMetadata: { filename: hashBasedFilename },
			});

			return c.json(
				createSuccessResponse({
					url: `/images/${objectKey}`,
					key: objectKey,
				}),
				201,
			);
		} catch (error: unknown) {
			console.error("Upload image failed.", error);
			return handleCommonErrors(c, error, "Failed to upload image");
		}
	});

	api.post("/happenings/analyze-photo", async (c) => {
		const user = c.get("user");
		const { eventParserService } = c.get("services" as any);
		try {
			const body = (await c.req.json()) as UrlRequest;
			const { key, timezone, language } = body;
			const visitorTimezone =
				timezone || c.req.header("X-Client-Timezone") || undefined;
			const visitorLanguage = language || undefined;
			const requestOrigin = new URL(c.req.url).origin;

			if (!key) {
				return c.json(
					createErrorResponse("Missing R2 object key", null, 400),
					400,
				);
			}

			const linksService = D1LinkService.create(c.env, user);
			const newEntry = await processSourceAndCreateEntry(
				eventParserService,
				linksService,
				c.env,
				{ type: "r2Photo", r2Key: key },
				requestOrigin,
				visitorTimezone,
				visitorLanguage,
			);
			return c.json(createSuccessResponse(newEntry), 201);
		} catch (error) {
			return handleCommonErrors(
				c,
				error,
				"R2 Photo analysis or event creation failed",
			);
		}
	});

	api.post("/happenings/analyze", async (c) => {
		const user = c.get("user");
		const { eventParserService } = c.get("services" as any);
		try {
			const body = (await c.req.json()) as UrlRequest;
			const { timezone, language } = body;
			const validatedUrl = validateAddRequest(body);
			const visitorTimezone =
				timezone || c.req.header("X-Client-Timezone") || undefined;
			const visitorLanguage = language || undefined;
			const requestOrigin = new URL(c.req.url).origin;

			const sourceInput: SourceInput = isDirectImageUrl(validatedUrl)
				? { type: "directPhotoUrl", photoUrl: validatedUrl }
				: { type: "url", url: validatedUrl };

			const linksService = D1LinkService.create(c.env, user);
			const newEntry = await processSourceAndCreateEntry(
				eventParserService,
				linksService,
				c.env,
				sourceInput,
				requestOrigin,
				visitorTimezone,
				visitorLanguage,
			);
			return c.json(createSuccessResponse(newEntry), 201);
		} catch (error) {
			return handleCommonErrors(c, error, "Analysis or event creation failed");
		}
	});

	api.delete("/happenings", async (c) => {
		const user = c.get("user");
		try {
			const body = await c.req.json();
			const ids = body.ids;

			if (!ids || !Array.isArray(ids) || ids.length === 0) {
				return c.json(
					createErrorResponse(
						"Missing or invalid IDs array in request body",
						null,
						400,
					),
					400,
				);
			}

			const linksService = D1LinkService.create(c.env, user);
			await linksService.deleteLinks(ids);
			return c.body(null, 204);
		} catch (error) {
			return handleCommonErrors(c, error, "Failed to delete happenings");
		}
	});

	api.post("/happenings/clear", async (c) => {
		const user = c.get("user");
		try {
			const linksService = D1LinkService.create(c.env, user);
			await linksService.clearAll();
			return c.body(null, 204);
		} catch (error) {
			return handleCommonErrors(c, error, "Failed to clear events");
		}
	});

	api.patch("/happenings/:id", async (c) => {
		const user = c.get("user");
		const id = c.req.param("id");
		if (!id) {
			return c.json(
				createErrorResponse("Missing happening ID", null, 400),
				400,
			);
		}

		try {
			const body = await c.req.json();
			if (!body.updates) {
				return c.json(
					createErrorResponse("Missing updates payload", null, 400),
					400,
				);
			}

			const linksService = D1LinkService.create(c.env, user);
			const updatedEntry = await linksService.updateLinkDetails(
				id,
				body.updates,
			);
			return c.json(createSuccessResponse(updatedEntry));
		} catch (error) {
			return handleCommonErrors(c, error, "Failed to update event");
		}
	});
};
