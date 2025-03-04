import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl } from '../public/helpers';
import { KVNamespace } from '@cloudflare/workers-types';
import { decode } from 'html-entities';
import { isValidUrl } from '../public/helpers';

// Define the expected request body types
interface UrlRequest {
	url: string;
}

interface UpdateRequest {
	url: string;
	updates: {
		title?: string;
		date?: string;
		time?: string;
		location?: string;
		description?: string;
		price?: string;
		organizer?: string;
		accessibility_caption?: string;
		image?: string;
	};
}

const corsHeaders = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET,POST,DELETE,PATCH,OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type',
};

// Helper functions to reduce code duplication
const handleError = (error: unknown, defaultMessage: string, status = 500) => {
	console.error(`${defaultMessage}:`, error);
	return {
		success: false,
		error: defaultMessage,
		details: error instanceof Error ? error.message : 'Unknown error',
		status,
	};
};

const validateUrlRequest = async (request: Request): Promise<{ url: string; error?: { message: string; status: number } }> => {
	try {
		const body = await request.json() as UrlRequest;
		if (!body.url) {
			return { url: '', error: { message: 'URL is required', status: 400 } };
		}

		// Decode the URL if it's encoded
		const decodedUrl = decodeURIComponent(body.url);

		if (!isValidUrl(decodedUrl)) {
			return { url: '', error: { message: 'Invalid URL format', status: 400 } };
		}
		return { url: decodedUrl };
	} catch (error) {
		console.error('URL validation error:', error);
		return { url: '', error: { message: 'Invalid request body', status: 400 } };
	}
};

export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	ASSETS?: { fetch: typeof fetch };
}

export function createApiRouter(env: Env): Router {
	const links = new KVLinkService(env.HAPPENINGS);
	const router = new Router();

	const jsonResponse = (data: unknown, status = 200) =>
		new Response(JSON.stringify(data), {
			status,
			headers: {
				...corsHeaders,
				'Content-Type': 'application/json',
			},
		});

	// Handle CORS preflight for all API routes
	router.add(
		'OPTIONS',
		'/api/*',
		async () =>
			new Response(null, {
				headers: corsHeaders,
			}),
	);

	// GET /api/links - Get all links
	router.add('GET', '/api/links', async () => {
		try {
			const entries = await links.getLinks();
			return jsonResponse({ success: true, entries });
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to fetch links');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// POST /api/links - Add new link
	router.add('POST', '/api/links', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse({ success: false, error: validation.error.message }, validation.error.status);
		}

		try {
			const cleanedUrl = normalizeEventUrl(validation.url);
			return jsonResponse(await links.addLink(cleanedUrl));
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to add link', 400);
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// POST /api/analyze - Analyze URL
	router.add('POST', '/api/analyze', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse({ success: false, error: validation.error.message }, validation.error.status);
		}

		try {
			const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
			const details = await ai.parseEventDetails(validation.url);

			if (!details || !details.title || !details.date) {
				return jsonResponse(
					{
						success: false,
						error: 'Failed to parse event details',
					},
					400,
				);
			}

			await links.addLink(validation.url);
			const entries = await links.updateLinkDetails(validation.url, details);

			return jsonResponse({
				success: true,
				entries,
			});
		} catch (error) {
			const errorResponse = handleError(error, 'Analysis failed');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// DELETE /api/links - Delete link
	router.add('DELETE', '/api/links', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse({ success: false, error: validation.error.message }, validation.error.status);
		}

		try {
			const entries = await links.deleteLink(validation.url);
			return jsonResponse({
				success: true,
				entries,
			});
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to delete link');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// POST /api/links/clear - Clear all links
	router.add('POST', '/api/links/clear', async () => {
		try {
			const data = await links.clearAll();
			return jsonResponse({ success: true, entries: data });
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to clear links');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// POST /api/links/force-clear - Force clear everything
	router.add('POST', '/api/links/force-clear', async () => {
		try {
			await env.HAPPENINGS.delete('links');
			const list = await env.HAPPENINGS.list();
			await Promise.all(list.keys.map((key: { name: string }) => env.HAPPENINGS.delete(key.name)));
			return jsonResponse({
				success: true,
				message: 'Database completely reset',
			});
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to force clear');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// POST /api/test/decode - Test Unicode decoding
	router.add('POST', '/api/test/decode', async (request) => {
		try {
			const body = await request.json() as { text?: string };
			if (!body.text) {
				return jsonResponse({
					success: false,
					error: 'Missing text field'
				}, 400);
			}

			const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
			const decoded = ai.testDecodeText(body.text);

			return jsonResponse({
				success: true,
				original: body.text,
				decoded: decoded,
			});
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to decode text');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// PATCH /api/links - Update link details
	router.add('PATCH', '/api/links', async (request) => {
		try {
			const body = (await request.json()) as UpdateRequest;
			if (!body.url || !body.updates) {
				return jsonResponse({ success: false, error: 'Missing url or updates' }, 400);
			}

			const entries = await links.getLinks();
			const normalizedUrl = normalizeEventUrl(body.url);
			const entry = entries.find((e) => e.url === normalizedUrl);

			if (!entry) {
				return jsonResponse({ success: false, error: 'Event not found' }, 404);
			}

			const updatedDetails = {
				title: body.updates.title || entry.details?.title || 'Untitled Event',
				date: body.updates.date || entry.details?.date || 'Date TBD',
				time: body.updates.time || entry.details?.time || 'No specific time',
				location: body.updates.location || entry.details?.location || 'Location TBD',
				description: body.updates.description || entry.details?.description || 'No description available',
				price: body.updates.price || entry.details?.price || 'Price not specified',
				organizer: body.updates.organizer || entry.details?.organizer || 'Organizer not specified',
				accessibility_caption: body.updates.accessibility_caption || entry.details?.accessibility_caption || '',
				image: body.updates.image || entry.details?.image || '',
			};

			const updatedEntries = await links.updateLinkDetails(normalizedUrl, updatedDetails);
			return jsonResponse({ success: true, entries: updatedEntries });
		} catch (error) {
			const errorResponse = handleError(error, 'Failed to update event');
			return jsonResponse(errorResponse, errorResponse.status);
		}
	});

	// GET /api/proxy - Proxy route
	router.add('GET', '/api/proxy', async (request) => {
		const rawUrl = new URL(request.url).searchParams.get('url');
		if (!rawUrl) {
			return new Response('Missing URL', { status: 400 });
		}

		const urlParam = decodeHtmlEntities(rawUrl);
		try {
			const imageResp = await fetch(urlParam, {
				headers: {
					'User-Agent':
						'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
					Referer: 'https://www.instagram.com/',
				},
			});
			return new Response(imageResp.body, {
				headers: {
					...corsHeaders,
					'Content-Type': imageResp.headers.get('Content-Type') || 'image/jpeg',
					'Cache-Control': 'public, max-age=604800',
				},
			});
		} catch (error) {
			console.error('Proxy error:', error);
			return new Response('Proxy error', { status: 500 });
		}
	});

	return router;
}

function decodeHtmlEntities(text: string): string {
	return decode(text, { level: 'all' });
}
