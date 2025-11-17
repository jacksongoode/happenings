import type { EventParserService } from "../../services/ai";
import {
	createErrorResponse,
	createResponse,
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
	eventParser,
}: DebugRouteDeps) => {
	router.add(
		"GET",
		"/api/debug/files",
		async () => {
			try {
				const files = await eventParser.listDebugFiles();
				return jsonResponse(createSuccessResponse({ files }));
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to list debug files", error),
				);
			}
		},
		false,
	);

	router.add(
		"GET",
		"/api/debug/content/:filename",
		async (_request, _env, _user, params) => {
			try {
				const filename = params?.filename;
				if (!filename) {
					return jsonResponse(
						createErrorResponse("Missing filename parameter", null, 400),
					);
				}

				const content = await eventParser.getDebugContent(filename);

				if (!content) {
					return jsonResponse(
						createErrorResponse("Debug file not found", null, 404),
					);
				}

				return createResponse(content, 200, "text/html");
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to retrieve debug content", error),
				);
			}
		},
		false,
	);
};
