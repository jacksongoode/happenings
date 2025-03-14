import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl } from '../public/helpers';
import { KVNamespace } from '@cloudflare/workers-types';
import { decodeHTML } from 'entities';
import { isValidUrl } from '../public/helpers';
import { User, createSessionToken, isValidEmojiPassword, isValidUsername } from './utils/auth';
import { v4 as uuidv4 } from 'uuid';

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

interface UserCredentials {
	username: string;
	password: string;
}

export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	ASSETS?: { fetch: typeof fetch };
}

export function createApiRouter(env: Env, user?: User): Router {
	const links = new KVLinkService(env.HAPPENINGS, user);
	const router = new Router();

	const jsonResponse = <T>(response: ApiResponse<T>) =>
		new Response(JSON.stringify(response), {
			status: 'status' in response ? response.status : 200,
			headers: {
				...corsHeaders,
				'Content-Type': 'application/json',
			},
		});

	// Handle CORS prefligh
	router.add('OPTIONS', '/api/*', async () => new Response(null, { headers: corsHeaders }));

	// GET /api/events
	router.add('GET', '/api/events', async () => {
		try {
			const entries = await links.getLinks();
			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to fetch events', error));
		}
	});

	// POST /api/events
	router.add('POST', '/api/events', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const cleanedUrl = normalizeEventUrl(validation.url);
			const result = await links.addLink(cleanedUrl);
			return jsonResponse(createSuccessResponse(result));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to add event', error, 400));
		}
	});

	// POST /api/events/analyze
	router.add('POST', '/api/events/analyze', async (request) => {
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

	// DELETE /api/events
	router.add('DELETE', '/api/events', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const entries = await links.deleteLink(validation.url);
			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to delete event', error));
		}
	});

	// POST /api/events/clear
	router.add('POST', '/api/events/clear', async () => {
		try {
			const data = await links.clearAll();
			return jsonResponse(createSuccessResponse(data));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to clear events', error));
		}
	});

	// POST /api/events/force-clear
	router.add('POST', '/api/events/force-clear', async () => {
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

	// PATCH /api/events
	router.add('PATCH', '/api/events', async (request) => {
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

	// Auth endpoints
	
	// POST /api/register - Register a new user
	router.add('POST', '/api/register', async (request) => {
		try {
			const { username, password } = await request.json() as UserCredentials;
			
			if (!username || !password) {
				return jsonResponse(createErrorResponse('Username and password are required', null, 400));
			}
			
			if (!isValidUsername(username)) {
				return jsonResponse(createErrorResponse('Invalid username format. Use 3-20 lowercase alphanumeric characters or hyphens.', null, 400));
			}
			
			if (!isValidEmojiPassword(password)) {
				return jsonResponse(createErrorResponse('Invalid password. Use 1-5 emoji characters.', null, 400));
			}
			
			// Check if user exists
			const existingUser = await env.HAPPENINGS.get(`user:${username}`);
			if (existingUser) {
				return jsonResponse(createErrorResponse('Username already taken', null, 409));
			}
			
			// Create new user
			const newUser: User & { password: string } = {
				id: username,
				username,
				password,
				isAuthenticated: true
			};
			
			await env.HAPPENINGS.put(`user:${username}`, JSON.stringify(newUser));
			
			// Create session
			const sessionToken = createSessionToken(newUser);
			
			const response = jsonResponse(createSuccessResponse({ username }));
			response.headers.set('Set-Cookie', `happenings_session=${sessionToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
			
			return response;
		} catch (error) {
			return jsonResponse(createErrorResponse('Registration failed', error));
		}
	});
	
	// POST /api/login - Login a user
	router.add('POST', '/api/login', async (request) => {
		try {
			const { username, password } = await request.json() as UserCredentials;
			
			if (!username || !password) {
				return jsonResponse(createErrorResponse('Username and password are required', null, 400));
			}
			
			// Get user from KV
			const userJson = await env.HAPPENINGS.get(`user:${username}`);
			if (!userJson) {
				return jsonResponse(createErrorResponse('Invalid credentials', null, 401));
			}
			
			const storedUser = JSON.parse(userJson) as User & { password: string };
			if (storedUser.password !== password) {
				return jsonResponse(createErrorResponse('Invalid credentials', null, 401));
			}
			
			// Create session
			const sessionUser: User = {
				id: storedUser.id,
				username: storedUser.username,
				isAuthenticated: true
			};
			const sessionToken = createSessionToken(sessionUser);
			
			const response = jsonResponse(createSuccessResponse({ username }));
			response.headers.set('Set-Cookie', `happenings_session=${sessionToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
			
			return response;
		} catch (error) {
			return jsonResponse(createErrorResponse('Login failed', error));
		}
	});
	
	// POST /api/logout - Logout a user
	router.add('POST', '/api/logout', async () => {
		const response = jsonResponse(createSuccessResponse({ success: true }));
		response.headers.set('Set-Cookie', 'happenings_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
		return response;
	});
	
	// GET /api/me - Get current user info
	router.add('GET', '/api/me', async () => {
		if (!user || user.id === 'anonymous') {
			return jsonResponse(createErrorResponse('Not authenticated', null, 401));
		}
		
		return jsonResponse(createSuccessResponse({
			username: user.username,
			isAuthenticated: user.isAuthenticated
		}));
	});

	// DELETE /api/account - Delete user account and all data
	router.add('DELETE', '/api/account', async () => {
		if (!user || user.id === 'anonymous') {
			return jsonResponse(createErrorResponse('Not authenticated', null, 401));
		}
		
		try {
			// Delete user data
			await env.HAPPENINGS.delete(`user:${user.username}`);
			
			// Delete user's links
			const linkService = new KVLinkService(env.HAPPENINGS, user);
			await linkService.clearAll();
			
			// Clear session
			const response = jsonResponse(createSuccessResponse({ success: true }));
			response.headers.set('Set-Cookie', 'happenings_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
			
			return response;
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to delete account', error));
		}
	});

	return router;
}

function decodeHtmlEntities(text: string): string {
	return decodeHTML(text);
}
