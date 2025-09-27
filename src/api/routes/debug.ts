import { EventParserService } from "../../services/ai";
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
}

export const registerDebugRoutes = ({ router, env }: DebugRouteDeps) => {
	router.add(
		"GET",
		"/api/debug/files",
		async () => {
			try {
				const eventParserService = new EventParserService(
					env.GROQ_API_KEY,
					env.HAPPENINGS,
					env.MAX_AI_CONTENT_LENGTH,
				);
				const files = await eventParserService.listDebugFiles();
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

				const eventParserService = new EventParserService(
					env.GROQ_API_KEY,
					env.HAPPENINGS,
					env.MAX_AI_CONTENT_LENGTH,
				);
				const content = await eventParserService.getDebugContent(filename);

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
