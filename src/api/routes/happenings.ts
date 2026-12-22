import type { Hono } from "hono";
import type { LinkEntry } from "../../../common/types";
import { EventParserService } from "../../services/ai-orchestrator";
import { D1LinkService } from "../../services/links";
import { CalendarPage } from "../../services/parsers/luma";
import { getSource } from "../../services/sources";
import { storeImage } from "../../utils/helpers";
import {
	createSuccessResponse,
	handleApiError,
	NO_CACHE_HEADERS,
	resolveRequestOrigin,
	respondError,
} from "../helpers";
import type { AuthenticatedEnv } from "../index";
import { subscribe } from "./subscriptions";
import {
	processSourceAndCreateEntry,
	toSourceInput,
	type UrlRequest,
} from "../../utils/happenings";

export const registerHappeningsRoutes = (api: Hono<AuthenticatedEnv>) => {
	api.get("/happenings", async (c) => {
		const user = c.get("user");
		try {
			const entries: LinkEntry[] = await (c.get("entries") ??
				D1LinkService.create(c.env, user).getLinks());
			return c.json(createSuccessResponse(entries), 200, NO_CACHE_HEADERS);
		} catch (error) {
			return handleApiError(c, error, "Failed to fetch events");
		}
	});

	api.post("/happenings/upload-image", async (c) => {
		try {
			const contentType = c.req.header("Content-Type");
			const imageBuffer = await c.req.arrayBuffer();

			if (!imageBuffer || imageBuffer.byteLength === 0) {
				return respondError(c, "Missing image data in request body", 400);
			}

			const key = await storeImage(
				c.env.IMAGE_BUCKET,
				imageBuffer,
				contentType,
			);

			return c.json(createSuccessResponse({ url: `/images/${key}`, key }), 201);
		} catch (error: unknown) {
			console.error("Upload image failed.", error);
			return handleApiError(c, error, "Failed to upload image");
		}
	});

	api.post("/happenings/analyze-photo", async (c) => {
		const user = c.get("user");
		const eventParserService = EventParserService.create(c.env, user.id);

		try {
			const body = (await c.req.json()) as UrlRequest;
			const { key, palette, timezone, language } = body;
			const visitorTimezone =
				timezone || c.req.header("X-Client-Timezone") || undefined;
			const visitorLanguage = language || undefined;
			const requestOrigin = resolveRequestOrigin(c);

			if (!key) {
				return respondError(c, "Missing R2 object key", 400);
			}

			const linksService = D1LinkService.create(c.env, user);
			const newEntry = await processSourceAndCreateEntry(
				eventParserService,
				linksService,
				c.env,
				{ type: "r2Photo", r2Key: key, palette },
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
		const body = (await c.req.json()) as UrlRequest;
		const { timezone, language } = body;
		const user = c.get("user");
		const eventParserService = EventParserService.create(c.env, user.id);

		try {
			const link = body.url ?? body.text ?? "";
			const page = getSource(link)?.resolve?.(link);
			if (page) return await subscribe(c, page, timezone);

			const sourceInput = toSourceInput(body);
			const visitorTimezone =
				timezone || c.req.header("X-Client-Timezone") || undefined;
			const visitorLanguage = language || undefined;
			const requestOrigin = resolveRequestOrigin(c);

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
			if (error instanceof CalendarPage)
				return subscribe(c, error.url, timezone);
			return handleApiError(c, error, "Analysis or event creation failed");
		}
	});

	api.delete("/happenings", async (c) => {
		const user = c.get("user");
		try {
			const body = await c.req.json();
			const ids = body.ids;

			if (!ids || !Array.isArray(ids) || ids.length === 0) {
				return respondError(
					c,
					"Missing or invalid IDs array in request body",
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
			return respondError(c, "Missing happening ID", 400);
		}

		try {
			const body = await c.req.json();
			if (!body.updates) {
				return respondError(c, "Missing updates payload", 400);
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
