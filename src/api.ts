import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl } from '../public/helpers';
import { KVNamespace } from '@cloudflare/workers-types';
import { decodeHTML } from 'entities';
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

// Clean API Response Types
interface ApiErrorDetails {
	message: string;
	details?: string;
}

interface ApiError {
	success: false;
	error: ApiErrorDetails;
	status: number;
}

interface ApiSuccess<T> {
	success: true;
	data: T;
}

type ApiResponse<T> = ApiError | ApiSuccess<T>;

const corsHeaders = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET,POST,DELETE,PATCH,OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type',
};

// Error handling utilities
const createErrorResponse = (message: string, error: unknown, status = 500): ApiError => {
	console.error(`${message}:`, error);
	return {
		success: false,
		error: {
			message,
			details: error instanceof Error ? error.message : 'Unknown error',
		},
		status,
	};
};

const createSuccessResponse = <T>(data: T): ApiSuccess<T> => ({
	success: true,
	data,
});

const validateUrlRequest = async (request: Request): Promise<{ url: string; error?: ApiErrorDetails & { status: number } }> => {
	try {
		const body = (await request.json()) as UrlRequest;
		if (!body.url) {
			return {
				url: '',
				error: {
					message: 'URL is required',
					status: 400,
				},
			};
		}

		const decodedUrl = decodeURIComponent(body.url);
		if (!isValidUrl(decodedUrl)) {
			return {
				url: '',
				error: {
					message: 'Invalid URL format',
					status: 400,
				},
			};
		}
		return { url: decodedUrl };
	} catch (error) {
		console.error('URL validation error:', error);
		return {
			url: '',
			error: {
				message: 'Invalid request body',
				status: 400,
			},
		};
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

	const jsonResponse = <T>(response: ApiResponse<T>) =>
		new Response(JSON.stringify(response), {
			status: 'status' in response ? response.status : 200,
			headers: {
				...corsHeaders,
				'Content-Type': 'application/json',
			},
		});

	// Handle CORS preflight
	router.add('OPTIONS', '/api/*', async () => new Response(null, { headers: corsHeaders }));

	// GET /api/links
	router.add('GET', '/api/links', async () => {
		try {
			const entries = await links.getLinks();
			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to fetch links', error));
		}
	});

	// POST /api/links
	router.add('POST', '/api/links', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const cleanedUrl = normalizeEventUrl(validation.url);
			const result = await links.addLink(cleanedUrl);
			return jsonResponse(createSuccessResponse(result));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to add link', error, 400));
		}
	});

	// POST /api/analyze - Analyze URL
	router.add('POST', '/api/analyze', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
			const details = await ai.parseEventDetails(validation.url);

			if (!details || !details.title || !details.date) {
				return jsonResponse(createErrorResponse('Failed to parse event details', null, 400));
			}

			await links.addLink(validation.url);
			const entries = await links.updateLinkDetails(validation.url, details);

			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Analysis failed', error));
		}
	});

	// DELETE /api/links - Delete link
	router.add('DELETE', '/api/links', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const entries = await links.deleteLink(validation.url);
			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to delete link', error));
		}
	});

	// POST /api/links/clear - Clear all links
	router.add('POST', '/api/links/clear', async () => {
		try {
			const data = await links.clearAll();
			return jsonResponse(createSuccessResponse(data));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to clear links', error));
		}
	});

	// POST /api/links/force-clear - Force clear everything
	router.add('POST', '/api/links/force-clear', async () => {
		try {
			await env.HAPPENINGS.delete('links');
			const list = await env.HAPPENINGS.list();
			await Promise.all(list.keys.map((key: { name: string }) => env.HAPPENINGS.delete(key.name)));
			return jsonResponse(
				createSuccessResponse({
					message: 'Database completely reset',
				}),
			);
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to force clear', error));
		}
	});

	// POST /api/test/decode - Test Unicode decoding
	router.add('POST', '/api/test/decode', async (request) => {
		try {
			const body = (await request.json()) as { text?: string };
			if (!body.text) {
				return jsonResponse(createErrorResponse('Missing text field', null, 400));
			}

			const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
			const decoded = ai.testDecodeText(body.text);

			return jsonResponse(
				createSuccessResponse({
					original: body.text,
					decoded: decoded,
				}),
			);
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to decode text', error));
		}
	});

	// PATCH /api/links - Update link details
	router.add('PATCH', '/api/links', async (request) => {
		try {
			const body = (await request.json()) as UpdateRequest;
			if (!body.url || !body.updates) {
				return jsonResponse(createErrorResponse('Missing url or updates', null, 400));
			}

			const entries = await links.getLinks();
			const normalizedUrl = normalizeEventUrl(body.url);
			const entry = entries.find((e) => e.url === normalizedUrl);

			if (!entry) {
				return jsonResponse(createErrorResponse('Event not found', null, 404));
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
			return jsonResponse(createSuccessResponse(updatedEntries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to update event', error));
		}
	});

	// GET /api/proxy - Proxy route
	router.add('GET', '/api/proxy', async (request) => {
		const rawUrl = new URL(request.url).searchParams.get('url');
		if (!rawUrl) {
			return jsonResponse(createErrorResponse('Missing URL', null, 400));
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

			// For binary responses like images, we'll return a direct Response instead of using jsonResponse
			if (!imageResp.ok) {
				return jsonResponse(createErrorResponse('Failed to fetch image', null, imageResp.status));
			}

			return new Response(imageResp.body, {
				headers: {
					...corsHeaders,
					'Content-Type': imageResp.headers.get('Content-Type') || 'image/jpeg',
					'Cache-Control': 'public, max-age=604800',
				},
			});
		} catch (error) {
			return jsonResponse(createErrorResponse('Proxy error', error, 500));
		}
	});

	return router;
}

function decodeHtmlEntities(text: string): string {
	return decodeHTML(text);
}
