import type { Hono } from "hono";
import { createErrorResponse, createSuccessResponse } from "../helpers";
import type { AuthenticatedEnv } from "../index";

export const registerDebugRoutes = (api: Hono<AuthenticatedEnv>) => {
	api.get("/debug/content/:filename", async (c) => {
		const { eventParserService } = c.get("services");
		const filename = c.req.param("filename");
		if (!filename)
			return c.json(createErrorResponse("Missing filename", null, 400), 400);

		try {
			const content = await eventParserService.getDebugContent(filename);
			if (!content) return c.text("Debug content not found", 404);

			return new Response(content, {
				headers: { "Content-Type": "text/html; charset=utf-8" },
			});
		} catch (error) {
			return c.json(
				createErrorResponse("Failed to fetch debug content", error),
				500,
			);
		}
	});

	api.get("/debug/list", async (c) => {
		const { eventParserService } = c.get("services");
		try {
			const list = await eventParserService.listDebugFiles();
			return c.json(createSuccessResponse(list));
		} catch (error) {
			return c.json(
				createErrorResponse("Failed to list debug sessions", error),
				500,
			);
		}
	});
};
