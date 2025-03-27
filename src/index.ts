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
import { getUserFromRequest } from './utils/auth';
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
		// Add a log to see if the worker is even called for '/'
		console.log(`[Worker] Fetch handler called for: ${url.pathname}`);

		const user = getUserFromRequest(request);
		const apiRouter = createApiRouter(env, user);

		// --- API Route Handling ---
		if (url.pathname.startsWith('/api/')) {
			try {
				// Pass only request and env to handle
				const response = await apiRouter.handle(request, env); // This should now type-check correctly

				// Handle cases where the router doesn't find a matching route
				if (response === null) {
					console.log(`[Worker] API route not found by router: ${url.pathname}`);
					return new Response('API endpoint not found.', { status: 404 });
				}

				return response; // Return the response from the matched API route
			} catch (err: any) {
				// Log unexpected errors from the API router
				console.error(`[Worker] API Error: ${err instanceof Error ? err.stack : String(err)}`);
				return new Response('Internal Server Error', { status: 500 });
			}
		}

		// --- Static Asset Handling ---
		// For any other request, attempt to serve static assets.
		// This relies on the 'ASSETS' binding configured in wrangler.toml.
		try {
			console.log(`[Worker] Attempting to serve static asset for: ${url.pathname}`);
			// The `env.ASSETS.fetch` function will handle serving files from the directory
			// specified in wrangler.toml or return a 404 response if the file isn't found.
			return await env.ASSETS.fetch(request);
		} catch (e) {
			// If env.ASSETS.fetch throws an error (it usually returns a 404 Response instead),
			// return a 500 error.
			console.error(`[Worker] Error fetching static asset: ${e}`);
			return new Response('Internal Server Error fetching asset', { status: 500 });
		}
	},
} satisfies ExportedHandler<Env>;
