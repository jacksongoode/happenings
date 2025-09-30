import { EventParserService } from "../services/ai";
import { KVLinkService } from "../services/links";
import type { ServerUser } from "../utils/auth-utils";
import { corsHeaders } from "./helpers";
import { Router } from "./router";
import { registerAuthRoutes } from "./routes/auth";
import { registerCalendarRoutes } from "./routes/calendar";
import { registerDebugRoutes } from "./routes/debug";
import { registerHappeningsRoutes } from "./routes/happenings";
import { registerProxyRoutes } from "./routes/proxy";

export function createApiRouter(env: Env, user: ServerUser): Router {
	const router = new Router();
	const linksService = new KVLinkService(env.HAPPENINGS, user);
	const eventParserService = new EventParserService(
		env.GROQ_API_KEY,
		env.HAPPENINGS,
		env.MAX_AI_CONTENT_LENGTH,
	);
	const globalLinks = new KVLinkService(env.HAPPENINGS, {
		id: "anonymous",
		username: "anonymous",
		isAuthenticated: false,
	});

	router.add(
		"OPTIONS",
		"/api/*",
		async () => new Response(null, { headers: corsHeaders }),
		false,
	);

	registerHappeningsRoutes({
		router,
		env,
		linksService,
		eventParser: eventParserService,
	});
	registerAuthRoutes({ router, env, linksService });
	registerCalendarRoutes({ router, env });
	registerProxyRoutes({ router, globalLinks });

	registerDebugRoutes({ router, env });

	return router;
}
