import type { EventParserService } from "../../services/ai";
import {
	createErrorResponse,
	createSuccessResponse,
	jsonResponse,
} from "../helpers";
import type { Router } from "../router";

interface DebugRouteDeps {
	router: Router;
	env: Env;
	eventParser: EventParserService;
}

export const registerDebugRoutes = ({
	router,
	env,
	eventParser,
}: DebugRouteDeps) => {
	router.add(
		"GET",
		"/api/debug/content/:filename",
		async ({ params }) => {
			const filename = params?.filename;
			if (!filename) {
				return jsonResponse(createErrorResponse("Missing filename", null, 400));
			}

			try {
				const content = await eventParser.getDebugContent(filename);
				if (!content) {
					return new Response("Debug content not found", { status: 404 });
				}

				return new Response(content, {
					headers: { "Content-Type": "text/html; charset=utf-8" },
				});
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to fetch debug content", error),
				);
			}
		},
		false,
	);

	router.add(
		"GET",
		"/api/debug/list",
		async () => {
			try {
				const list = await eventParser.listDebugFiles();
				return jsonResponse(createSuccessResponse(list));
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to list debug sessions", error),
				);
			}
		},
		false,
	);
};
