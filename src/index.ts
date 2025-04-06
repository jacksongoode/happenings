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
// Import the new verification function and ServerUser type
import { verifySessionValue, type ServerUser } from './utils/auth-utils';
// Remove the old import: import { getUserFromRequest } from './utils/auth';
// Import your specific error type if you have one for router misses
// import { NotFoundError } from './utils/errors';

// Use the globally generated Env type if possible, or ensure this matches
export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	AI: Ai; // Assuming Ai type is available globally or via import
	// Use the Fetcher type for the ASSETS binding
	ASSETS: Fetcher;
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		// Remove extra logging
		// console.log(`[Worker] Fetch handler called for: ${request.method} ${url.pathname}`);

		// User Authentication
		let user: ServerUser; // Use ServerUser type

		// 1. Get cookie header
		const cookieHeader = request.headers.get('Cookie');
		// console.log(`[Worker] Received Cookie header: ${cookieHeader || 'None'}`);

		// 2. Parse cookies
		const cookies = cookieHeader ? Object.fromEntries(cookieHeader.split(';').map((c) => c.trim().split('='))) : {};
		// 3. Get specific session cookie value
		const sessionValue = cookies['happenings_session'];
		// console.log(`[Worker] Extracted sessionValue: ${sessionValue || 'Not Found'}`);

		// 4. Verify the simple session value
		const verifiedUser = verifySessionValue(sessionValue);
		// console.log(`[Worker] Verified user from session: ${JSON.stringify(verifiedUser) || 'null'}`);

		if (verifiedUser) {
			// Basic verification passed, treat as logged in
			user = verifiedUser as ServerUser;
		} else {
			// If verification fails or no cookie, set anonymous user
			user = { id: 'anonymous', username: 'anonymous', isAuthenticated: false };
		}
		// console.log(`[Worker] Effective user for request: ${JSON.stringify(user)}`);
		// End User Authentication

		const apiRouter = createApiRouter(env, user);

		// API Route Handling
		if (url.pathname.startsWith('/api/')) {
			try {
				// Pass the request, env, and determined user to the router's handle method
				const response = await apiRouter.handle(request, env, user); // Pass user here

				// Handle cases where the router doesn't find a matching route
				if (response === null) {
					// console.log(`[Worker] API route not found by router: ${url.pathname}`);
					return new Response('API endpoint not found.', { status: 404 });
				}

				return response; // Return the response from the matched API route
			} catch (err: any) {
				// Log unexpected errors from the API router
				console.error(`[Worker] API Error: ${err instanceof Error ? err.stack : String(err)}`);
				return new Response('Internal Server Error', { status: 500 });
			}
		}

		// Static Asset Handling
		try {
			// console.log(`[Worker] Attempting to serve static asset for: ${url.pathname}`);
			return await env.ASSETS.fetch(request);
		} catch (e) {
			console.error(`[Worker] Error fetching static asset: ${e}`);
			return new Response('Internal Server Error fetching asset', { status: 500 });
		}
	},
} satisfies ExportedHandler<Env>;
