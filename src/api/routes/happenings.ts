import type { Hono } from "hono";
import type { LinkEntry } from "../../../common/types";
import { isDirectImageUrl } from "../../../common/utils/url";
import { getMimeTypeExtension } from "../../utils/url-server";
import { D1LinkService } from "../../services/links";
import { generateImageHash } from "../../utils/helpers";
import {
	createErrorResponse,
	createSuccessResponse,
	handleApiError,
	NO_CACHE_HEADERS,
} from "../helpers";
import type { AuthenticatedEnv } from "../index";
import {
	processSourceAndCreateEntry,
	type SourceInput,
	type UrlRequest,
	validateAddRequest,
} from "../../utils/happenings";

export const registerHappeningsRoutes = (api: Hono<AuthenticatedEnv>) => {
	api.get("/happenings", async (c) => {
		const user = c.get("user");
		try {
			const linksService = D1LinkService.create(c.env, user);
			const entries: LinkEntry[] = await linksService.getLinks();
			return c.json(createSuccessResponse(entries), 200, NO_CACHE_HEADERS);
		} catch (error) {
			return handleApiError(c, error, "Failed to fetch events");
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
			return handleApiError(c, error, "Failed to upload image");
		}
	});

	api.post("/happenings/analyze-photo", async (c) => {
		const user = c.get("user");
		const { eventParserService } = c.get("services");

		try {
			const body = (await c.req.json()) as UrlRequest;
			const { key, timezone, language } = body;
			const visitorTimezone =
				timezone || c.req.header("X-Client-Timezone") || undefined;
			const visitorLanguage = language || undefined;
			const urlObj = new URL(c.req.url);
			const originHeader = c.req.header("origin");
			const refererHeader = c.req.header("referer");
			const host = c.req.header("host");

			let requestOrigin = urlObj.origin;
			if (originHeader) {
				requestOrigin = originHeader;
			} else if (refererHeader) {
				requestOrigin = new URL(refererHeader).origin;
			} else if (host) {
				requestOrigin = `${urlObj.protocol}//${host}`;
			}

			// In local dev, wrangler spoofing can make origin look like production
			if (urlObj.protocol === "http:" && !requestOrigin.includes("localhost")) {
				requestOrigin = "http://localhost:8787";
			}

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
				c.executionCtx,
			);
			return c.json(createSuccessResponse(newEntry), 201);
		} catch (error) {
			return handleApiError(
				c,
				error,
				"R2 Photo analysis or event creation failed",
			);
		}
	});

	api.post("/happenings/analyze", async (c) => {
		const user = c.get("user");
		const { eventParserService } = c.get("services");

		try {
			const body = (await c.req.json()) as UrlRequest;
			const { timezone, language } = body;
			const validatedUrl = validateAddRequest(body);
			const visitorTimezone =
				timezone || c.req.header("X-Client-Timezone") || undefined;
			const visitorLanguage = language || undefined;
			const urlObj = new URL(c.req.url);
			const originHeader = c.req.header("origin");
			const refererHeader = c.req.header("referer");
			const host = c.req.header("host");

			let requestOrigin = urlObj.origin;
			if (originHeader) {
				requestOrigin = originHeader;
			} else if (refererHeader) {
				requestOrigin = new URL(refererHeader).origin;
			} else if (host) {
				requestOrigin = `${urlObj.protocol}//${host}`;
			}

			// In local dev, wrangler spoofing can make origin look like production
			if (urlObj.protocol === "http:" && !requestOrigin.includes("localhost")) {
				requestOrigin = "http://localhost:8787";
			}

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
				c.executionCtx,
			);
			return c.json(createSuccessResponse(newEntry), 201);
		} catch (error) {
			return handleApiError(c, error, "Analysis or event creation failed");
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
			return handleApiError(c, error, "Failed to delete happenings");
		}
	});

	api.post("/happenings/clear", async (c) => {
		const user = c.get("user");
		try {
			const linksService = D1LinkService.create(c.env, user);
			await linksService.clearAll();
			return c.body(null, 204);
		} catch (error) {
			return handleApiError(c, error, "Failed to clear events");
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
			return handleApiError(c, error, "Failed to update event");
		}
	});
};
