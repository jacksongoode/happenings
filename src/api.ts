import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl, isValidUrl } from '../common/utils/url-utils';
import type { LinkEntry, EntryDetails, User as CommonUser } from '../common/types';
import { KVNamespace } from '@cloudflare/workers-types';
import { decodeHTML } from 'entities';
import { createSessionValue, isValidEmojiPassword, isValidUsername, type User as ServerUser } from './utils/auth-utils';
import { v4 as uuidv4 } from 'uuid';

// Define the expected request body types
interface UrlRequest {
	url: string;
}

interface UpdateRequest {
	url: string;
	updates: Partial<EntryDetails>;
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

export function createApiRouter(env: Env, user?: ServerUser): Router {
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

	// GET /api/happenings
	router.add('GET', '/api/happenings', async () => {
		try {
			const entries: LinkEntry[] = await links.getLinks();
			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to fetch events', error));
		}
	});

	// POST /api/happenings
	router.add('POST', '/api/happenings', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const cleanedUrl = normalizeEventUrl(validation.url);
			const result = await links.addLink(cleanedUrl);
			return jsonResponse(createSuccessResponse(result));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to add happening', error, 400));
		}
	});

	// POST /api/happenings/analyze
	router.add('POST', '/api/happenings/analyze', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
			const details: EntryDetails | null = await ai.parseEventDetails(validation.url);

			if (!details || !details.title || !details.date) {
				return jsonResponse(createErrorResponse('Failed to parse happening details', null, 400));
			}

			await links.addLink(validation.url);
			const entries = await links.updateLinkDetails(validation.url, details);

			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Analysis failed', error));
		}
	});

	// DELETE /api/happenings
	router.add('DELETE', '/api/happenings', async (request) => {
		const validation = await validateUrlRequest(request);
		if (validation.error) {
			return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
		}

		try {
			const entries = await links.deleteLink(validation.url);
			return jsonResponse(createSuccessResponse(entries));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to delete happening', error));
		}
	});

	// POST /api/happenings/clear
	router.add('POST', '/api/happenings/clear', async () => {
		try {
			const data = await links.clearAll();
			return jsonResponse(createSuccessResponse(data));
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to clear events', error));
		}
	});

	// POST /api/happenings/force-clear
	router.add('POST', '/api/happenings/force-clear', async () => {
		try {
			await env.HAPPENINGS.delete('links');
			const list = await env.HAPPENINGS.list();
			await Promise.all(list.keys.map((key: { name: string }) => env.HAPPENINGS.delete(key.name)));

			// Clear the session cookie as well
			const response = jsonResponse(
				createSuccessResponse({
					message: 'Database completely reset',
				}),
			);
			addSessionClearCookie(response);
			return response;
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

	// PATCH /api/happenings
	router.add('PATCH', '/api/happenings', async (request) => {
		try {
			const body = (await request.json()) as UpdateRequest;
			if (!body.url || !body.updates) {
				return jsonResponse(createErrorResponse('Missing url or updates', null, 400));
			}

			const entries: LinkEntry[] = await links.getLinks();
			const normalizedUrl = normalizeEventUrl(body.url);
			const entry = entries.find((e) => e.url === normalizedUrl);

			if (!entry) {
				return jsonResponse(createErrorResponse('Event not found', null, 404));
			}

			const updatedDetails: EntryDetails = {
				...(entry.details || {}),
				...body.updates,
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

		const urlParam = decodeHTML(rawUrl);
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

	// GET /api/proxy-page - Proxy HTML content for iframe
	router.add('GET', '/api/proxy-page', async (request) => {
		const rawUrl = new URL(request.url).searchParams.get('url');
		if (!rawUrl) {
			return jsonResponse(createErrorResponse('Missing URL', null, 400));
		}

		// Helper to create absolute URLs, returning null on error
		const makeAbsoluteUrl = (path: string | null, base: string): string | null => {
			if (!path) return null;
			try {
				// Avoid trying to absolutize javascript: or fragment links
				if (path.startsWith('javascript:') || path.startsWith('#')) {
					return path;
				}
				return new URL(path, base).toString();
			} catch (e) {
				console.error(`Error creating absolute URL for path "${path}" with base "${base}"`);
				return null; // Return null if URL creation fails
			}
		};

		const urlParam = decodeHTML(rawUrl);
		try {
			const targetResp = await fetch(urlParam, {
				headers: {
					'User-Agent':
						'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
					// Add any other headers that might be necessary, like Accept
					Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
				},
			});

			if (!targetResp.ok) {
				return new Response(`Failed to fetch page: ${targetResp.statusText}`, { status: targetResp.status });
			}

			// Use HTMLRewriter to modify paths
			const rewriter = new HTMLRewriter()
				.on('link[rel="stylesheet"]', {
					element(element: Element) {
						const href = element.getAttribute('href');
						const absoluteUrl = makeAbsoluteUrl(href, urlParam);
						if (absoluteUrl) {
							element.setAttribute('href', absoluteUrl);
						}
					},
				})
				.on('script', {
					element(element: Element) {
						const src = element.getAttribute('src');
						// Always remove integrity attributes to prevent SRI failures during proxying
						element.removeAttribute('integrity');

						if (src) {
							// Remove known problematic/non-essential 3rd-party scripts
							if (src.includes('js-agent.newrelic.com')) {
								element.remove();
								return; // Skip further processing for this removed element
							}

							// Create an absolute URL based on the original page URL
							const absoluteUrl = makeAbsoluteUrl(src, urlParam);
							if (absoluteUrl) {
								element.setAttribute('src', absoluteUrl);
							}
						}
					},
				})
				.on('a', {
					element(element: Element) {
						const href = element.getAttribute('href');
						if (href) {
							try {
								// Avoid rewriting javascript: or # links
								if (!href.startsWith('javascript:') && !href.startsWith('#')) {
									const absoluteUrl = new URL(href, urlParam).toString();
									element.setAttribute('href', absoluteUrl);
								}
							} catch (e) {
								console.error(`Invalid anchor URL ${href} on ${urlParam}`);
							}
						}
						const absoluteUrl = makeAbsoluteUrl(element.getAttribute('href'), urlParam);
						if (absoluteUrl) {
							element.setAttribute('href', absoluteUrl);
						}
					},
				})
				.on('img', {
					element(element: Element) {
						const src = element.getAttribute('src');
						if (src) {
							const absoluteUrl = makeAbsoluteUrl(src, urlParam);
							if (absoluteUrl) {
								element.setAttribute('src', absoluteUrl);
							}
						}
					},
				})
				.on('form', {
					element(element: Element) {
						const action = element.getAttribute('action');
						if (action) {
							const absoluteUrl = makeAbsoluteUrl(action, urlParam);
							if (absoluteUrl) {
								element.setAttribute('action', absoluteUrl);
							}
						}
					},
				});

			// Create new headers, filtering out problematic ones
			const headers = new Headers();
			targetResp.headers.forEach((value, key) => {
				const lowerKey = key.toLowerCase();
				if (lowerKey !== 'x-frame-options' && lowerKey !== 'content-security-policy' && lowerKey !== 'content-security-policy-report-only') {
					headers.set(key, value);
				}
			});

			// Ensure content type is set correctly
			if (!headers.has('Content-Type')) {
				headers.set('Content-Type', 'text/html; charset=utf-8');
			}

			// Transform the response body using the rewriter
			const transformedResponse = rewriter.transform(targetResp);

			// Add CORS headers
			headers.set('Access-Control-Allow-Origin', '*');

			// Return the transformed response with modified headers
			return new Response(transformedResponse.body, {
				status: targetResp.status,
				statusText: targetResp.statusText,
				headers: headers,
			});
		} catch (error) {
			console.error('Page Proxy error:', error);
			return new Response('Proxy error', { status: 500 });
		}
	});

	// Auth endpoints

	// POST /api/register - Register a new user
	router.add('POST', '/api/register', async (request) => {
		try {
			const { username, password } = (await request.json()) as UserCredentials;

			if (!username || !password) {
				return jsonResponse(createErrorResponse('Username and password are required', null, 400));
			}

			if (!isValidUsername(username)) {
				return jsonResponse(
					createErrorResponse('Invalid username format. Use 3-20 lowercase alphanumeric characters or hyphens.', null, 400),
				);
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
			const newUser: ServerUser & { password: string } = {
				id: username,
				username,
				password,
				isAuthenticated: true,
			};

			await env.HAPPENINGS.put(`user:${username}`, JSON.stringify(newUser));

			// Create simple session value
			const sessionValue = createSessionValue(newUser);

			const response = jsonResponse(createSuccessResponse({ username: newUser.username }));
			response.headers.set('Set-Cookie', `happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);

			return response;
		} catch (error) {
			return jsonResponse(createErrorResponse('Registration failed', error));
		}
	});

	// POST /api/login - Login a user
	router.add('POST', '/api/login', async (request) => {
		try {
			const { username, password } = (await request.json()) as UserCredentials;

			if (!username || !password) {
				return jsonResponse(createErrorResponse('Username and password are required', null, 400));
			}

			// Get user from KV
			const userJson = await env.HAPPENINGS.get(`user:${username}`);
			if (!userJson) {
				return jsonResponse(createErrorResponse('Invalid credentials', null, 401));
			}

			const storedUser = JSON.parse(userJson) as ServerUser & { password: string };
			if (storedUser.password !== password) {
				return jsonResponse(createErrorResponse('Invalid credentials', null, 401));
			}

			// Create session user object (needed for createSessionValue)
			const sessionUser: ServerUser = {
				id: storedUser.id,
				username: storedUser.username,
				isAuthenticated: true,
			};

			// Create simple session value
			const sessionValue = createSessionValue(sessionUser);

			const response = jsonResponse(createSuccessResponse({ username: sessionUser.username }));
			response.headers.set('Set-Cookie', `happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);

			return response;
		} catch (error) {
			return jsonResponse(createErrorResponse('Login failed', error));
		}
	});

	// POST /api/logout - Logout a user
	router.add('POST', '/api/logout', async () => {
		const response = jsonResponse(createSuccessResponse({ success: true }));
		addSessionClearCookie(response);
		return response;
	});

	// GET /api/me - Get current user info
	router.add('GET', '/api/me', async () => {
		if (!user || user.id === 'anonymous') {
			return jsonResponse(createErrorResponse('Not authenticated', null, 401));
		}

		const clientUser: CommonUser = {
			username: user.username,
			isAuthenticated: user.isAuthenticated,
			id: user.id,
		};
		return jsonResponse(createSuccessResponse(clientUser));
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
			addSessionClearCookie(response);

			return response;
		} catch (error) {
			return jsonResponse(createErrorResponse('Failed to delete account', error));
		}
	});

	return router;
}

// Helper function to add the session clearing cookie header
const addSessionClearCookie = (response: Response): void => {
	response.headers.set('Set-Cookie', 'happenings_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
};
