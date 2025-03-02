import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl } from './utils/url-utils';
import { KVNamespace } from '@cloudflare/workers-types';
import { decode } from 'html-entities';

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

export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	ASSETS?: { fetch: typeof fetch };
}

export function createApiRouter(env: Env): Router {
	// Add debug logging
	console.log('Router initialization - API Key present:', !!env.GROQ_API_KEY);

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
			console.error('Fetch links error:', error);
			return jsonResponse(
				{
					success: false,
					error: 'Failed to fetch links',
					details: error instanceof Error ? error.message : 'Unknown error',
				},
				500,
			);
		}
	});

	// POST /api/links - Add new link
	router.add('POST', '/api/links', async (request) => {
		try {
			const body = (await request.json()) as UrlRequest;
			if (!body.url) throw new Error('URL is required');

			const cleanedUrl = normalizeEventUrl(body.url);
			return jsonResponse(await links.addLink(cleanedUrl));
		} catch (error) {
			console.error('Add link error:', error);
			const errorMessage = error instanceof Error ? error.message : 'Invalid request';
			return jsonResponse({ error: errorMessage }, 400);
		}
	});

	// POST /api/analyze - Analyze URL
	router.add('POST', '/api/analyze', async (request) => {
		try {
			const body = (await request.json()) as UrlRequest;
			if (!body.url) throw new Error('URL is required');

			// First analyze without saving
			const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
			const details = await ai.parseEventDetails(body.url);

			// Add validation check for required fields
			if (!details || !details.title || !details.date) {
				console.error('Missing required fields in analysis:', details);
				return jsonResponse(
					{
						success: false,
						error: 'Failed to parse event details',
					},
					400,
				);
			}

			// If details are valid, save the link and update
			await links.addLink(body.url);
			const entries = await links.updateLinkDetails(body.url, details);

			return jsonResponse({
				success: true,
				entries,
			});
		} catch (error) {
			console.error('Analysis error:', error);
			return jsonResponse(
				{
					success: false,
					error: error instanceof Error ? error.message : 'Analysis failed',
				},
				500,
			);
		}
	});

	// DELETE /api/links - Delete link
	router.add('DELETE', '/api/links', async (request) => {
		try {
			const body = (await request.json()) as UrlRequest;
			if (!body.url) throw new Error('URL is required');

			// Decode the URL if it's encoded
			const decodedUrl = decodeURIComponent(body.url);

			try {
				new URL(decodedUrl);
			} catch (urlError) {
				return jsonResponse(
					{
						success: false,
						error: 'Invalid URL',
						details: 'Please provide a valid URL',
					},
					400,
				);
			}

			const entries = await links.deleteLink(decodedUrl);
			return jsonResponse({
				success: true,
				entries,
			});
		} catch (error) {
			console.error('Delete error:', error); // Add logging
			return jsonResponse(
				{
					success: false,
					error: 'Failed to delete link',
					details: error instanceof Error ? error.message : 'Unknown error',
				},
				500,
			);
		}
	});

	// POST /api/links/clear - Clear all links
	router.add('POST', '/api/links/clear', async () => {
		try {
			const data = await links.clearAll();
			return jsonResponse({ success: true, entries: data });
		} catch (error) {
			return jsonResponse(
				{
					success: false,
					error: 'Failed to clear links',
					details: error instanceof Error ? error.message : 'Unknown error',
				},
				500,
			);
		}
	});

	// POST /api/links/force-clear - Force clear everything
	router.add('POST', '/api/links/force-clear', async () => {
		try {
			// Delete the entire namespace
			await env.HAPPENINGS.delete('links');

			// Delete all cached analyses
			const list = await env.HAPPENINGS.list();
			await Promise.all(list.keys.map((key: { name: string }) => env.HAPPENINGS.delete(key.name)));

			return jsonResponse({
				success: true,
				message: 'Database completely reset',
			});
		} catch (error) {
			return jsonResponse(
				{
					success: false,
					error: 'Failed to force clear',
					details: error instanceof Error ? error.message : 'Unknown error',
				},
				500,
			);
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
			console.error('Decode test error:', error);
			return jsonResponse(
				{
					success: false,
					error: 'Failed to decode text',
					details: error instanceof Error ? error.message : 'Unknown error',
				},
				500
			);
		}
	});

	// Add PATCH /api/links - Update link details
	router.add('PATCH', '/api/links', async (request) => {
		try {
			console.log('Handling PATCH request for /api/links');
			const body = (await request.json()) as UpdateRequest;
			console.log('Request body:', body);

			if (!body.url || !body.updates) {
				console.log('Missing required fields:', { url: !!body.url, updates: !!body.updates });
				return jsonResponse({ success: false, error: 'Missing url or updates' }, 400);
			}

			try {
				// Get current entries
				const entries = await links.getLinks();
				const normalizedUrl = normalizeEventUrl(body.url);
				const entry = entries.find((e) => e.url === normalizedUrl);

				if (!entry) {
					console.log('Entry not found for URL:', normalizedUrl);
					return jsonResponse({ success: false, error: 'Event not found' }, 404);
				}

				// Merge existing details with updates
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

				// Update the entry using the service
				const updatedEntries = await links.updateLinkDetails(normalizedUrl, updatedDetails);
				return jsonResponse({ success: true, entries: updatedEntries });
			} catch (error) {
				console.error('Error updating link:', error);
				throw error;
			}
		} catch (error) {
			console.error('Update error:', error);
			const message = error instanceof Error ? error.message : 'Unknown error occurred';
			return jsonResponse({ success: false, error: message }, 500);
		}
	});

	// GET /api/proxy - Proxy route
	router.add('GET', '/api/proxy', async (request) => {
		const rawUrl = new URL(request.url).searchParams.get('url');
		if (!rawUrl) {
			return new Response('Missing URL', { status: 400 });
		}
		// Decode any HTML entities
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
