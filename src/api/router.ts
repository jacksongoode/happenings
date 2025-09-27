import type { ServerUser } from "../utils/auth-utils";

/**
 * Handler function for processing route requests.
 * @param request The incoming request object
 * @param env Environment variables and bindings
 * @param user The authenticated user information
 * @param params Optional route parameters extracted from the URL
 * @returns Promise resolving to a Response
 */
type Handler = (
	request: Request,
	env: Env,
	user: ServerUser,
	params?: Record<string, string>,
) => Promise<Response>;

/**
 * Represents a route configuration in the router.
 */
interface Route {
	/** The route path pattern (e.g., '/api/items/:id') */
	path: string;
	/** HTTP method (GET, POST, PUT, DELETE, etc.) */
	method: string;
	/** Handler function to process matching requests */
	handler: Handler;
	/** Whether authentication is required for this route */
	authRequired: boolean;
	/** Parameter names extracted from the path pattern */
	paramNames?: string[];
	/** Compiled regular expression for matching URLs with parameters */
	regex?: RegExp;
	/** Indicates routes registered with a trailing wildcard (e.g. '/api/*') */
	isWildcard?: boolean;
	/** Prefix to match for wildcard routes */
	wildcardPrefix?: string;
}

/**
 * A simple HTTP router for handling API requests.
 * Supports path parameters (e.g., '/api/items/:id') and authentication requirements.
 */
export class Router {
	/** Collection of registered routes */
	private routes: Route[] = [];

	/**
	 * Adds a new route to the router.
	 * @param method HTTP method for this route
	 * @param path URL path pattern, can include parameters like '/:id'
	 * @param handler Function to handle matching requests
	 * @param authRequired Whether authentication is required
	 * @returns The router instance for chaining
	 */
	add(
		method: string,
		path: string,
		handler: Handler,
		authRequired = false,
	): Router {
		const paramNames: string[] = [];
		const isWildcard = path.endsWith("*");
		const wildcardPrefix = isWildcard ? path.slice(0, -1) : undefined;

		// Convert path segments like /:id into regex capture groups
		const pathRegex = path.replace(/\/:([^/]+)/g, (_, name) => {
			paramNames.push(name);
			return "/([^/]+)"; // Capture group for the parameter value
		});

		const regex =
			!isWildcard && paramNames.length > 0
				? new RegExp(`^${pathRegex}$`)
				: undefined;

		this.routes.push({
			method,
			path,
			handler,
			authRequired,
			regex,
			paramNames: paramNames.length > 0 ? paramNames : undefined,
			isWildcard,
			wildcardPrefix,
		});

		return this;
	}

	/**
	 * Processes an incoming request and routes it to the appropriate handler.
	 * @param request The incoming request object
	 * @param env Environment variables and bindings
	 * @param user The authenticated user information
	 * @returns Promise resolving to a Response, or null if no route matches
	 */
	async handle(
		request: Request,
		env: Env,
		user: ServerUser,
	): Promise<Response | null> {
		const url = new URL(request.url);
		const method = request.method;
		const pathname = url.pathname;

		for (const route of this.routes) {
			// Skip routes with non-matching methods
			if (route.method !== method) {
				continue;
			}

			// Check for a match and extract any parameters
			const params = this.matchRoute(route, pathname);

			// If we have a match (params can be undefined for non-parameterized routes)
			if (params !== null) {
				// Check authentication if required
				if (route.authRequired && (!user || user.id === "anonymous")) {
					return this.createAuthError();
				}

				// Execute the matched route's handler
				return route.handler(request, env, user, params);
			}
		}

		// No matching route found
		return null;
	}

	/**
	 * Attempts to match a route against a pathname and extract parameters.
	 * @param route The route to match against
	 * @param pathname The URL pathname to match
	 * @returns Record of parameters if matched, null if not matched
	 */
	private matchRoute(
		route: Route,
		pathname: string,
	): Record<string, string> | undefined | null {
		if (route.isWildcard) {
			return pathname.startsWith(route.wildcardPrefix ?? "") ? undefined : null;
		}
		// If the route has a regex pattern, try to match with it
		if (route.regex && route.paramNames && route.paramNames.length > 0) {
			const match = pathname.match(route.regex);

			if (match) {
				// Extract parameters from the match
				const params: Record<string, string> = {};
				route.paramNames.forEach((name, index) => {
					if (match[index + 1]) {
						params[name] = decodeURIComponent(match[index + 1]);
					}
				});
				return params;
			}
		}

		// Check for an exact path match (no parameters)
		if (route.path === pathname) {
			return undefined; // Match with no parameters
		}

		// No match found
		return null;
	}

	/**
	 * Creates a standardized authentication error response.
	 * @returns Authentication error response
	 */
	private createAuthError(): Response {
		const apiError = {
			success: false,
			error: { message: "Authentication required" },
			status: 401,
		};

		return new Response(JSON.stringify(apiError), {
			status: 401,
			headers: { "Content-Type": "application/json" },
		});
	}
}
