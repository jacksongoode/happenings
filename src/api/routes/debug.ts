import type { Hono } from "hono";
import type { ServerUser } from "../../utils/auth-utils";
import { createErrorResponse, createSuccessResponse } from "../helpers";

export const registerDebugRoutes = (
	api: Hono<{ Bindings: Env; Variables: { user: ServerUser } }>,
) => {
	api.get("/debug/content/:filename", async (c) => {
		const { eventParserService } = c.get("services" as any);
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
		const { eventParserService } = c.get("services" as any);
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
