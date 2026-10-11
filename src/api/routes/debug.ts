import type { Hono } from "hono";
import { respondError } from "../helpers";
import type { AuthenticatedEnv } from "../index";

export const registerDebugRoutes = (api: Hono<AuthenticatedEnv>) => {
	api.get("/debug/content/:filename", async (c) => {
		const { eventParserService } = c.get("services");
		const filename = c.req.param("filename");
		if (!filename) return respondError(c, "Missing filename", 400);

		try {
			const content = await eventParserService.getDebugContent(filename);
			if (!content) return c.text("Debug content not found", 404);

			return new Response(content, {
				headers: {
					"Content-Type": "text/html; charset=utf-8",
					"Cache-Control": "no-store",
					"X-Content-Type-Options": "nosniff",
				},
			});
		} catch (error) {
			return respondError(c, "Failed to fetch debug content", 500, error);
		}
	});
};
