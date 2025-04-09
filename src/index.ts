/**
 * Welcome to Cloudflare Workers! This is your first worker.
 *
 * - Run `npm run dev` in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run `npm run deploy` to publish your worker
 *
 * Bind resources to your worker in `wrangler.jsonc`. After adding bindings, a type definition for the
 * `Env` object can be regenerated with `npm run cf-typegen`.
 *
 * Learn more at https://developers.cloudflare.com/workers/
 */

import { createApiRouter } from './api';
import { verifySessionValue, type ServerUser } from './utils/auth-utils';

/**
 * Defines the environment variables and bindings expected by the Worker.
 * - HAPPENINGS: KV Namespace for storing application data.
 * - GROQ_API_KEY: API key for the Groq AI service.
 * - AI: Binding for Cloudflare Workers AI (if used).
 * - ASSETS: Fetcher binding for serving static assets.
 */
export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	AI: Ai;
	ASSETS: Fetcher;
}

/**
 * Extracts user information from the request's 'Cookie' header.
 * Verifies the session cookie value and returns a ServerUser object.
 * Defaults to an anonymous user if the cookie is missing or invalid.
 * @param request The incoming Request object.
 * @returns A ServerUser object representing the identified user.
 */
function getUserFromRequest(request: Request): ServerUser {
	const cookieHeader = request.headers.get('Cookie');
	const cookies = cookieHeader ? Object.fromEntries(cookieHeader.split(';').map((c) => c.trim().split('='))) : {};
	const sessionValue = cookies['happenings_session'];
	const verifiedUser = verifySessionValue(sessionValue);

	// Return the verified user or a default anonymous user object
	return verifiedUser ? (verifiedUser as ServerUser) : { id: 'anonymous', username: 'anonymous', isAuthenticated: false };
}

export default {
	/**
	 * The main fetch handler for the Cloudflare Worker.
	 * Routes requests starting with '/api/' to the API router.
	 * Serves static assets for all other requests via the ASSETS fetcher.
	 * Extracts user information for API routes.
	 * @param request The incoming request.
	 * @param env The environment bindings.
	 * @param ctx The execution context.
	 * @returns A Promise resolving to the Response.
	 */
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const user = getUserFromRequest(request);

		try {
			// Handle API routes
			if (url.pathname.startsWith('/api/')) {
				const apiRouter = createApiRouter(env, user);
				const response = await apiRouter.handle(request, env, user);

				// If the router didn't handle the route, return 404
				if (response === null) {
					return new Response('API endpoint not found.', { status: 404 });
				}
				return response; // Return the API response
			}

			// Fallback to serving static assets for non-API routes
			return await env.ASSETS.fetch(request);
		} catch (err: any) {
			// Log any errors that occur during API handling or asset fetching
			console.error(`[Worker] Fetch Error: ${err instanceof Error ? err.stack : String(err)}`);
			return new Response('Internal Server Error', { status: 500 });
		}
	},
} satisfies ExportedHandler<Env>;
