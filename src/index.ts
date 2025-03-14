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
import normalizeUrl from 'normalize-url';
import { getUserFromRequest } from './utils/auth';

export interface Env {
	HAPPENINGS: KVNamespace;
	ASSETS: { fetch: typeof fetch };
	GROQ_API_KEY: string;
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		// Extract user information from the request
		const user = getUserFromRequest(request);

		// Create router with user context
		const router = createApiRouter(env, user);

		// Try to handle the request with the router
		const response = await router.handle(request, env);
		if (response) return response;

		// Fall back to static assets
		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;
