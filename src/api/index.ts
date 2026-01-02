import type { KVNamespace } from "@cloudflare/workers-types";
import { EventParserService } from "../services/ai";
import { AiClientFactory } from "../services/ai-client";
import { FaviconService } from "../services/links";
import type { ServerUser } from "../utils/auth-utils";
import { corsHeaders } from "./helpers";
import { Router } from "./router";
import { registerAuthRoutes } from "./routes/auth";
import { registerCalendarRoutes } from "./routes/calendar";
import { registerDebugRoutes } from "./routes/debug";
import { registerHappeningsRoutes } from "./routes/happenings";
import { registerProxyRoutes } from "./routes/proxy";

export function createApiRouter(env: Env, _user: ServerUser): Router {
	const router = new Router();
	const faviconService = new FaviconService(env.HAPPENINGS as KVNamespace);

	const textClient = AiClientFactory.createClient(
		env.AI_PROVIDER,
		env.GROQ_API_KEY,
		env.CEREBRAS_API_KEY,
	);
	const visionClient = AiClientFactory.createClient(
		"groq", // Vision is always Groq for now
		env.GROQ_API_KEY,
		env.CEREBRAS_API_KEY,
	);

	const eventParserService = new EventParserService(
		env.AI_PROVIDER,
		textClient,
		visionClient,
		env.HAPPENINGS as KVNamespace,
		env.IMAGE_BUCKET as any,
		env.PUBLIC_WORKER_URL,
		env.MAX_AI_CONTENT_LENGTH,
		env.TEXT_MODEL ||
			(env.AI_PROVIDER === "cerebras" ? "gpt-oss-120b" : "openai/gpt-oss-20b"),
		env.VISION_MODEL || "meta-llama/llama-4-maverick-17b-128e-instruct",
		env.RETRY_COUNT || 3,
	);

	router.add(
		"OPTIONS",
		"/api/*",
		async () => new Response(null, { headers: corsHeaders }),
		false,
	);

	registerHappeningsRoutes({
		router,
		env,
		eventParser: eventParserService,
	});
	registerAuthRoutes({ router, env });
	registerCalendarRoutes({ router, env });
	registerProxyRoutes({ router, faviconService });

	registerDebugRoutes({ router, env, eventParser: eventParserService });

	return router;
}
