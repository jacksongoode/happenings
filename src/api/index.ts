import type { KVNamespace } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { EventParserService } from "../services/ai-orchestrator";
import { ContentFetcherService } from "../services/content-fetcher";
import { AiClientFactory } from "../services/ai-client";
import type { AiProvider } from "../services/ai-client";
import type { ServerUser } from "../utils/auth";
import { checkRateLimit } from "../utils/helpers";
import { registerAuthRoutes } from "./routes/auth";
import { registerCalendarRoutes } from "./routes/calendar";
import { registerDebugRoutes } from "./routes/debug";
import { registerHappeningsRoutes } from "./routes/happenings";
import { registerProxyRoutes } from "./routes/proxy";

/**
 * Unified Environment type for the Hono API.
 */
export type HonoEnv = {
	Bindings: Env;
	Variables: {
		user?: ServerUser;
		services: {
			eventParserService: EventParserService;
		};
	};
};

/**
 * Environment type for routes that require authentication.
 */
export type AuthenticatedEnv = HonoEnv & {
	Variables: {
		user: ServerUser;
	};
};

/**
 * Creates and configures the Hono API router.
 * All routes registered here are prefixed with /api (from src/index.ts).
 */
export function createApiRouter(): Hono<HonoEnv> {
	const api = new Hono<HonoEnv>();

	/**
	 * API Authentication Gate
	 * Blocks unauthorized access to all API routes except login, register, and logout.
	 */
	api.use("*", async (c, next) => {
		const user = c.get("user");
		const path = c.req.path;

		const isPublicRoute =
			path.endsWith("/login") ||
			path.endsWith("/register") ||
			path.endsWith("/logout") ||
			path.includes("/calendar/") ||
			path.includes("/debug/content/") ||
			path.includes("/proxy") ||
			path.includes("/favicon");

		if (!isPublicRoute && (!user || !user.isAuthenticated)) {
			return c.json(
				{
					success: false,
					message: "Unauthorized. Please log in to access this resource.",
				},
				401,
			);
		}

		// Rate Limit: 60 analysis requests per hour per user
		const isAnalysisRoute =
			c.req.path.endsWith("/happenings/analyze") ||
			c.req.path.endsWith("/happenings/analyze-photo");

		if (user?.id && isAnalysisRoute) {
			const rl = await checkRateLimit(
				c.env.HAPPENINGS as any,
				`analyze:${user.id}`,
				60,
				3600,
			);
			if (!rl.success) {
				return c.json(
					{
						success: false,
						message: "Analysis limit exceeded. Please try again in an hour.",
						error: {
							message: "Too many requests",
							details: "Analysis rate limit (60/hr) reached",
						},
					},
					429,
					{
						"Retry-After": (
							rl.reset - Math.floor(Date.now() / 1000)
						).toString(),
					},
				);
			}
		}

		await next();
	});

	// Initialize services and register routes on the 'api' instance
	api.use("*", async (c, next) => {
		const env = c.env;

		const textProvider = env.AI_PROVIDER as AiProvider;
		const textClient = AiClientFactory.createClient(
			textProvider,
			env.GROQ_API_KEY,
			env.CEREBRAS_API_KEY,
			env.AI as any,
			env.OPENROUTER_API_KEY,
		);
		// Vision can use a different provider/model than text; default to the
		// same provider when VISION_PROVIDER is unset.
		const visionProvider: AiProvider = env.VISION_PROVIDER || textProvider;
		const visionClient = AiClientFactory.createClient(
			visionProvider,
			env.GROQ_API_KEY,
			env.CEREBRAS_API_KEY,
			env.AI as any,
			env.OPENROUTER_API_KEY,
		);

		const fetcher = new ContentFetcherService(
			env.HAPPENINGS as KVNamespace,
			env.IMAGE_BUCKET as any,
			env.PUBLIC_WORKER_URL,
			env.MAX_AI_CONTENT_LENGTH,
		);

		const eventParserService = new EventParserService(
			textClient,
			visionClient,
			env.HAPPENINGS as KVNamespace,
			env.IMAGE_BUCKET as any,
			env.PUBLIC_WORKER_URL,
			env.MAX_AI_CONTENT_LENGTH,
			env.TEXT_MODEL ||
				(env.AI_PROVIDER === "cerebras"
					? "qwen-3-235b-a22b-instruct-2507"
					: "openai/gpt-oss-20b"),
			env.VISION_MODEL ||
				(env.VISION_PROVIDER === "openrouter"
					? "google/gemma-4-26b-a4b-it"
					: "qwen/qwen3.6-27b"),
			env.RETRY_COUNT || 3,
			fetcher,
		);

		c.set("services", { eventParserService });
		await next();
	});

	// Initialize auth-aware sub-api for protected routes
	const authApi = api as unknown as Hono<AuthenticatedEnv>;

	// The route registration functions will be updated to accept Hono instead of Router
	registerHappeningsRoutes(authApi);
	registerAuthRoutes(api);
	registerCalendarRoutes(api);
	registerProxyRoutes(api);
	registerDebugRoutes(authApi);

	return api;
}
