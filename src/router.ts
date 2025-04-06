type Handler = (request: Request, env: Env, user: ServerUser) => Promise<Response>;
type Route = {
	path: string;
	method: string;
	handler: Handler;
	authRequired: boolean;
};

import type { ServerUser } from './utils/auth-utils';

export class Router {
	private routes: Route[] = [];

	add(method: string, path: string, handler: Handler, authRequired = false) {
		this.routes.push({ method, path, handler, authRequired });
		return this;
	}

	async handle(request: Request, env: Env, user: ServerUser): Promise<Response | null> {
		const url = new URL(request.url);
		const method = request.method;
		const pathname = url.pathname;

		// Regex for the calendar route
		const calendarRouteRegex = /^\/api\/calendar\/(.+)\.ics$/;

		// Find a route that matches the method and path pattern
		const route = this.routes.find(
			(r) =>
				r.method === method &&
				(r.path === pathname || // Exact match OR
					(r.path === '/api/calendar/:token.ics' && calendarRouteRegex.test(pathname))), // Calendar route pattern match
		);

		if (!route) {
			// console.log(`[Router] Route not found for ${method} ${pathname}`);
			return null; // Route not found
		}

		// Check authentication if required by the matched route
		if (route.authRequired && (!user || user.id === 'anonymous')) {
			// Return a standard JSON error response for API routes
			const apiError = {
				success: false,
				error: { message: 'Authentication required' },
				status: 401,
			};
			return new Response(JSON.stringify(apiError), {
				status: 401,
				headers: { 'Content-Type': 'application/json' },
			});
		}

		// Pass user to the handler
		// Note: Parameter extraction (like the token) still happens in the handler itself
		return route.handler(request, env, user);
	}
}
