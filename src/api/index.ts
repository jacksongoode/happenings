import { Hono } from "hono";
import { EventParserService } from "../services/ai-orchestrator";
import type { LinkEntry } from "../../common/types";
import type { ServerUser } from "../utils/auth";
import { checkRateLimit } from "../utils/helpers";
import { registerAuthRoutes } from "./routes/auth";
import { registerCalendarRoutes } from "./routes/calendar";
import { registerDebugRoutes } from "./routes/debug";
import { registerHappeningsRoutes } from "./routes/happenings";
import { registerProxyRoutes } from "./routes/proxy";
import { registerSubscriptionRoutes } from "./routes/subscriptions";

/**
 * Unified Environment type for the Hono API.
 */
export type HonoEnv = {
	Bindings: Env;
	Variables: {
		user?: ServerUser;
		entries?: Promise<LinkEntry[]>;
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

/** Hourly caps: [path suffix, bucket, keyed by user or IP, max]. */
const RATE_LIMITS = [
	["/happenings/analyze", "analyze", "user", 120],
	["/happenings/analyze-photo", "analyze", "user", 120],
	["/happenings/upload-image", "upload", "user", 120],
	["/subscribe", "subscribe", "user", 20],
	["/register", "register", "ip", 5],
	["/login", "login", "ip", 20],
] as const;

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
			/\/calendar\/.+\.ics$/.test(path) ||
			path.endsWith("/favicon");

		if (!isPublicRoute && (!user || !user.isAuthenticated)) {
			return c.json(
				{
					success: false,
					message: "Unauthorized. Please log in to access this resource.",
				},
				401,
			);
		}

		const limit = RATE_LIMITS.find(([suffix]) => path.endsWith(suffix));
		const id =
			limit?.[2] === "ip" ? c.req.header("CF-Connecting-IP") : user?.id;
		if (limit && id) {
			const [, bucket, , max] = limit;
			const rl = await checkRateLimit(
				c.env.HAPPENINGS as any,
				`${bucket}:${id}`,
				max,
				3600,
			);
			if (!rl.success) {
				return c.json(
					{
						success: false,
						message: "Too many requests. Please try again in an hour.",
						error: {
							message: "Too many requests",
							details: `Rate limit (${max}/hr) reached`,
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
		const eventParserService = EventParserService.create(
			c.env,
			c.get("user")?.id,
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
	registerSubscriptionRoutes(authApi);
	registerDebugRoutes(authApi);

	return api;
}
