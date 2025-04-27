import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl, isValidUrl } from '../common/utils/url-utils';
import type { LinkEntry, EntryDetails, User as CommonUser } from '../common/types';
import { createSessionValue, isValidEmojiPassword, isValidUsername, type User as ServerUser } from './utils/auth-utils';
import { v4 as uuidv4 } from 'uuid';
import ical from 'ical-generator';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import { decodeHTML } from 'entities';
dayjs.extend(customParseFormat);

interface UrlRequest {
	url?: string; // Make url optional for photo uploads
	dataUrl?: string; // Add dataUrl for photo uploads
	filename?: string; // Add filename for photo uploads
	key?: string; // Add key for R2 object analysis trigger
}

interface UpdateRequest {
	updates: Partial<EntryDetails>;
}

interface BatchDeleteRequest {
	ids: string[];
}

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
	'Access-Control-Allow-Origin': '*', // Consider restricting in production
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

/**
 * Validates the request body for adding a new link.
 * Ensures the presence and validity of the 'url' property.
 * @param request The incoming Request object.
 * @returns A promise resolving to an object containing the decoded URL or an error object.
 */
const validateAddRequest = async (request: Request): Promise<{ url: string; error?: ApiErrorDetails & { status: number } }> => {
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

/**
 * Generates an iCalendar (.ics) file content string from a list of LinkEntry objects.
 * Filters entries to include only those with necessary details (title, startDate).
 * Constructs calendar events with appropriate start/end times and details.
 * @param entries An array of LinkEntry objects.
 * @returns A string containing the generated iCalendar data.
 */
const generateICS = (entries: LinkEntry[]): string => {
	const calendar = ical({
		name: 'Happenings',
		prodId: '//github.com/jck/happening//EN',
	});

	entries
		// Ensure details and startDate are present for calendar entry
		.filter((entry): entry is LinkEntry & { details: Required<Pick<EntryDetails, 'title' | 'startDate'>> } =>
			Boolean(entry.details?.title && entry.details?.startDate),
		)
		.forEach((entry) => {
			const { startDate, startTime, endDate, endTime } = entry.details;
			let startDateTime: Date | null = null;
			let endDateTime: Date | null = null;
			let isAllDay = true;

			// --- Construct Start Date/Time ---
			const startStringToParse = startTime ? `${startDate} ${startTime}` : startDate;
			const parsedStart = dayjs(startStringToParse);

			if (parsedStart.isValid()) {
				startDateTime = parsedStart.toDate();
				isAllDay = !startTime;
			} else {
				console.warn(`[generateICS] Failed to parse start date/time for ${entry.url}: Date='${startDate}', Time='${startTime}'`);
				return;
			}

			// --- Construct End Date/Time (if applicable) ---
			if (endDate || endTime) {
				const datePartForEnd = endDate || startDate;
				let timePartForEnd = endTime || (isAllDay ? null : startTime);

				if (datePartForEnd && timePartForEnd && !isAllDay) {
					const endStringToParse = `${datePartForEnd} ${timePartForEnd}`;
					const parsedEnd = dayjs(endStringToParse);
					if (parsedEnd.isValid() && parsedEnd.isAfter(parsedStart)) {
						endDateTime = parsedEnd.toDate();
					} else {
						console.warn(
							`[generateICS] Invalid or non-chronological end time for ${entry.url}. EndDateTime will be omitted. Start: '${startStringToParse}', End Attempted: '${endStringToParse}'`,
						);
					}
				} else if (datePartForEnd && isAllDay) {
					const parsedEnd = dayjs(datePartForEnd).add(1, 'day');
					if (parsedEnd.isValid() && parsedEnd.isAfter(parsedStart)) {
						endDateTime = parsedEnd.toDate();
					}
				}
			}

			// Build description
			const descriptionLines: string[] = [];
			if (entry.details.description) descriptionLines.push(entry.details.description);
			if (entry.details.price) descriptionLines.push(`Price: ${entry.details.price}`);
			if (entry.details.organizer) descriptionLines.push(`Organizer: ${entry.details.organizer}`);
			descriptionLines.push(`Link: ${entry.url}`);

			calendar.createEvent({
				id: `happening-${entry.id}`,
				start: startDateTime,
				end: endDateTime,
				allDay: isAllDay,
				summary: entry.details.title,
				description: descriptionLines.join(' - '),
				location: entry.details.location || undefined,
				url: entry.url,
			});
		});

	return calendar.toString();
};

export interface Env {
	HAPPENINGS: KVNamespace;
	GROQ_API_KEY: string;
	ASSETS?: { fetch: typeof fetch };
	IMAGE_BUCKET: R2Bucket; // Add R2 bucket binding
	PUBLIC_WORKER_URL: string; // Add the public URL variable
}

/**
 * Creates and configures the main API router.
 * Defines all API endpoints, including handlers for happenings, analysis, authentication, proxy, and calendar feeds.
 * @param env The environment bindings (KV namespace, API keys, etc.).
 * @param user The authenticated user object derived from the request.
 * @returns An instance of the configured Router.
 */
export function createApiRouter(env: Env, user: ServerUser): Router {
	const links = new KVLinkService(env.HAPPENINGS, user);
	const router = new Router();

	/** Helper to create a standard Response object with CORS headers. */
	const createResponse = (body: string | null, status = 200, contentType = 'application/json', extraHeaders = {}) =>
		new Response(body, {
			status,
			headers: {
				...corsHeaders,
				...(contentType && { 'Content-Type': contentType }), // Conditionally add Content-Type
				...extraHeaders,
			},
		});

	/** Helper to create a JSON response using the standardized ApiResponse format. */
	const jsonResponse = <T>(response: ApiResponse<T>, createdStatus?: number) =>
		createResponse(JSON.stringify(response), createdStatus ?? ('status' in response ? response.status : 200));

	router.add('OPTIONS', '/api/*', async () => new Response(null, { headers: corsHeaders }), false);

	router.add(
		'GET',
		'/api/happenings',
		async () => {
			try {
				const entries: LinkEntry[] = await links.getLinks();
				return jsonResponse(createSuccessResponse(entries));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to fetch events', error));
			}
		},
		true,
	);

	// Endpoint to upload image blob to R2
	router.add(
		'POST',
		'/api/happenings/upload-image',
		async (request, env) => {
			try {
				const filenameHeader = request.headers.get('X-Filename');
				const filename = filenameHeader ? decodeURIComponent(filenameHeader) : `upload-${uuidv4()}`;
				const contentType = request.headers.get('Content-Type') || 'application/octet-stream';

				if (!request.body) {
					return jsonResponse(createErrorResponse('Missing image data in request body', null, 400));
				}

				// Generate a unique key for R2
				const fileExtension = filename.split('.').pop() || 'jpg'; // Default to jpg if no extension
				const objectKey = `uploads/${uuidv4()}.${fileExtension}`;

				// Upload to R2
				const r2Object = await env.IMAGE_BUCKET.put(objectKey, request.body, {
					httpMetadata: { contentType },
					// Add custom metadata if needed, e.g., original filename
					customMetadata: { filename },
				});

				console.log(`Uploaded ${filename} to R2 with key: ${objectKey}`);

				// Return the key to the client
				return jsonResponse(createSuccessResponse({ key: objectKey }), 201);
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to upload image', error));
			}
		},
		true, // Requires authentication
	);

	// New endpoint to serve images directly from R2
	router.add(
		'GET',
		'/api/images/:key',
		async (request, env, _user, params) => {
			const key = params?.key;
			if (!key) {
				return new Response('Missing image key', { status: 400 });
			}

			try {
				const object = await env.IMAGE_BUCKET.get(key);

				if (object === null) {
					return new Response('Image not found', { status: 404 });
				}

				// Set appropriate headers for the image response
				const headers = new Headers();
				object.writeHttpMetadata(headers); // Copies Content-Type, etc. from R2 metadata
				headers.set('etag', object.httpEtag);
				headers.set('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year

				return new Response(object.body, {
					headers,
				});
			} catch (error) {
				console.error(`Failed to fetch image with key ${key}:`, error);
				return new Response('Error fetching image', { status: 500 });
			}
		},
		false, // Publicly accessible endpoint to serve images
	);

	// Endpoint to trigger analysis of an image stored in R2 (using its key)
	router.add(
		'POST',
		'/api/happenings/analyze-photo', // Keep endpoint name, but change functionality
		async (request, env) => {
			try {
				const body = (await request.json()) as UrlRequest;
				const { key, filename } = body; // Expect R2 key now

				if (!key) {
					return jsonResponse(createErrorResponse('Missing R2 object key', null, 400));
				}

				// Construct the URL pointing to our new image serving endpoint
				const requestUrl = new URL(request.url);
				// Use the public URL if running locally, otherwise use the request's origin
				const baseUrl = requestUrl.hostname === 'localhost' ? env.PUBLIC_WORKER_URL : requestUrl.origin;
				const imageUrl = `${baseUrl}/api/images/${key}`; // Use public or request origin

				console.log(`[analyze-photo] Constructed Image URL for Groq: ${imageUrl}`); // Add logging

				// Use filename for the pseudo-URL in the database
				const pseudoUrl = `photo://${filename || key}`; // Use key if filename missing

				// 1. Parse details using the R2 URL
				const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
				const visitorTimezone = request.headers.get('X-Client-Timezone') || undefined;
				// We need to modify parseEventDetailsFromPhotoUrl to accept a URL
				const details: EntryDetails | null = await ai.parseEventDetailsFromPhotoUrl(imageUrl, filename, visitorTimezone);

				// 2. Validate details
				if (!details || !details.title || !details.date) { // Keep validation
					console.warn('Photo analysis failed or returned insufficient details', { r2Key: key, filename, details });
					// Optionally delete the failed R2 object here?
					// await env.IMAGE_BUCKET.delete(key);
					return jsonResponse(createErrorResponse('Failed to analyze photo details sufficiently', null, 422));
				}

				// 3. Add link using the pseudo-URL and parsed details
				// The 'image' field in details should now contain the R2 public URL
				const newEntry = await links.addLink(pseudoUrl, details);

				// Optionally delete the R2 object after successful analysis and DB entry?
				// ctx.waitUntil(env.IMAGE_BUCKET.delete(key)); // Use waitUntil for background deletion

				return jsonResponse(createSuccessResponse(newEntry), 201); // Return 201 Created
			} catch (error) {
				const errorMessage = error instanceof Error ? error.message : String(error);
				// Handle potential duplicate error from addLink or other errors
				if (errorMessage === 'Link already exists') {
					return jsonResponse(createErrorResponse('This photo appears to be a duplicate', error, 409));
				}
				return jsonResponse(createErrorResponse('Photo analysis or event creation failed', error));
			}
		},
		true, // Requires authentication
	);


	router.add(
		'POST',
		'/api/happenings/analyze', // Keep the original endpoint for URLs
		async (request) => {
			const validation = await validateAddRequest(request);
			if (validation.error) {
				return jsonResponse(createErrorResponse(validation.error.message, null, validation.error.status));
			}

			try {
				// 1. Parse details first
				const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
				const visitorTimezone = request.headers.get('X-Client-Timezone') || undefined;
				const details: EntryDetails | null = await ai.parseEventDetails(validation.url, visitorTimezone);

				// 2. Validate details - Fail if insufficient before creating DB entry
				if (!details || !details.title || !details.date) {
					console.warn('Analysis failed or returned insufficient details, no entry created.', { url: validation.url, details });
					// Return a specific error indicating analysis failure
					return jsonResponse(createErrorResponse('Failed to analyze event details sufficiently', null, 422)); // 422 Unprocessable Entity
				}

				// 3. Add link with details only if analysis succeeded
				// It should handle duplicate checks internally based on URL.
				const newEntry = await links.addLink(validation.url, details);

				return jsonResponse(createSuccessResponse(newEntry), 201); // Return 201 Created with the new entry
			} catch (error) {
				// Handle potential duplicate error from addLink or other errors
				const errorMessage = error instanceof Error ? error.message : String(error);
				if (errorMessage === 'Link already exists') {
					return jsonResponse(createErrorResponse(errorMessage, error, 409)); // 409 Conflict
				}
				// Handle other potential errors during analysis or DB write
				return jsonResponse(createErrorResponse('Analysis or event creation failed', error));
			}
		},
		true,
	);

	router.add(
		'DELETE',
		'/api/happenings',
		async (request: Request) => {
			try {
				// Expect a body with an array of IDs
				const body = (await request.json()) as BatchDeleteRequest;
				const ids = body.ids;

				if (!ids || !Array.isArray(ids) || ids.length === 0) {
					return jsonResponse(createErrorResponse('Missing or invalid IDs array in request body', null, 400));
				}

				// Use the new batch delete method
				await links.deleteLinks(ids);
				return createResponse(null, 204, undefined); // Return 204 No Content
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to delete happenings', error));
			}
		},
		true,
	);

	router.add(
		'POST',
		'/api/happenings/clear',
		async () => {
			try {
				await links.clearAll();
				return createResponse(null, 204, undefined); // Return 204 No Content
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to clear events', error));
			}
		},
		true,
	);

	router.add(
		'POST',
		'/api/happenings/force-clear',
		async () => {
			try {
				await env.HAPPENINGS.delete('links');
				const list = await env.HAPPENINGS.list();
				await Promise.all(list.keys.map((key: { name: string }) => env.HAPPENINGS.delete(key.name)));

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
		},
		false,
	);

	router.add(
		'PATCH',
		'/api/happenings/:id',
		async (request: Request, _env: Env, _user: ServerUser, params: { id?: string } | undefined) => {
			const id = params?.id;
			if (!id) {
				return jsonResponse(createErrorResponse('Missing happening ID', null, 400));
			}

			try {
				const body = (await request.json()) as UpdateRequest;
				if (!body.updates) {
					return jsonResponse(createErrorResponse('Missing updates payload', null, 400));
				}

				const updatedEntry = await links.updateLinkDetails(id, body.updates);
				return jsonResponse(createSuccessResponse(updatedEntry));
			} catch (error) {
				const errorMessage = error instanceof Error ? error.message : String(error);
				if (errorMessage.includes('not found')) {
					return jsonResponse(createErrorResponse('Event not found', error, 404));
				}
				return jsonResponse(createErrorResponse('Failed to update event', error));
			}
		},
		true,
	);

	router.add(
		'GET',
		'/api/proxy',
		async (request) => {
			const url = new URL(request.url);
			const rawUrlParam = url.searchParams.get('url');
			if (!rawUrlParam) {
				return jsonResponse(createErrorResponse('Missing URL parameter', null, 400));
			}

			const urlParam = decodeHTML(rawUrlParam);

			if (!isValidUrl(urlParam)) {
				return jsonResponse(createErrorResponse('Invalid URL format after decoding', null, 400));
			}

			const headers: HeadersInit = {
				'User-Agent':
					'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
			};

			try {
				const proxiedOrigin = new URL(urlParam).origin;
				if (proxiedOrigin.startsWith('http')) {
					headers['Referer'] = proxiedOrigin + '/';
				}
			} catch (e) {
				console.warn(`[Proxy] Failed to parse origin from decoded URL: ${urlParam}`, e);
			}

			const imageResp = await fetch(urlParam, {
				headers: headers,
			});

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
		},
		false,
	);

	router.add(
		'GET',
		'/api/calendar/:token.ics',
		async (request) => {
			const url = new URL(request.url);
			const match = url.pathname.match(/^\/api\/calendar\/(.+)\.ics$/);
			const token = match ? match[1] : null;

			if (!token) {
				return createResponse('Invalid calendar URL format.', 400, 'text/plain');
			}

			try {
				const tokenKey = `token:${token}`;
				const username = await env.HAPPENINGS.get(tokenKey);

				if (!username) {
					return createResponse('Invalid or expired calendar token.', 404, 'text/plain');
				}

				const calendarUser: ServerUser = { id: username, username: username, isAuthenticated: true };
				const userLinks = new KVLinkService(env.HAPPENINGS, calendarUser);
				const entries = await userLinks.getLinks();

				const icsContent = generateICS(entries);
				return createResponse(icsContent, 200, 'text/calendar', {
					'Cache-Control': 'no-cache, no-store, must-revalidate',
					Pragma: 'no-cache',
					Expires: '0',
				});
			} catch (error) {
				console.error(`[ICS Generation Error] Token: ${token}`, error);
				return createResponse('Failed to generate calendar file.', 500, 'text/plain');
			}
		},
		false,
	);

	// Register
	router.add(
		'POST',
		'/api/register',
		async (request) => {
			try {
				const { username, password } = (await request.json()) as UserCredentials;

				if (!username || !password) {
					return jsonResponse(createErrorResponse('Username and password are required', null, 400));
				}
				if (!isValidUsername(username)) {
					return jsonResponse(createErrorResponse('Invalid username format.', null, 400));
				}
				if (!isValidEmojiPassword(password)) {
					return jsonResponse(createErrorResponse('Invalid password format.', null, 400));
				}

				const userKey = `user:${username}`;
				const existingUser = await env.HAPPENINGS.get(userKey);
				if (existingUser) {
					return jsonResponse(createErrorResponse('Username already taken', null, 409));
				}

				const calendarToken = uuidv4();
				const tokenKey = `token:${calendarToken}`;

				const newUser: ServerUser & { password: string; calendarToken: string } = {
					id: username,
					username,
					password,
					isAuthenticated: true,
					calendarToken: calendarToken,
				};

				await env.HAPPENINGS.put(userKey, JSON.stringify(newUser));
				await env.HAPPENINGS.put(tokenKey, username);

				const sessionUser: ServerUser = { id: newUser.id, username: newUser.username, isAuthenticated: true };
				const sessionValue = createSessionValue(sessionUser);

				const response = jsonResponse(createSuccessResponse({ username: newUser.username }));
				response.headers.set('Set-Cookie', `happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse('Registration failed', error));
			}
		},
		false,
	);

	// Login
	router.add(
		'POST',
		'/api/login',
		async (request) => {
			try {
				const { username, password } = (await request.json()) as UserCredentials;
				if (!username || !password) {
					return jsonResponse(createErrorResponse('Username and password are required', null, 400));
				}

				const userJson = await env.HAPPENINGS.get(`user:${username}`);
				if (!userJson) {
					return jsonResponse(createErrorResponse('Invalid credentials', null, 401));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & { password: string };
				if (storedUser.password !== password) {
					return jsonResponse(createErrorResponse('Invalid credentials', null, 401));
				}

				const sessionUser: ServerUser = {
					id: storedUser.id,
					username: storedUser.username,
					isAuthenticated: true,
				};
				const sessionValue = createSessionValue(sessionUser);

				const response = jsonResponse(createSuccessResponse({ username: sessionUser.username }));
				response.headers.set('Set-Cookie', `happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse('Login failed', error));
			}
		},
		false,
	);

	router.add(
		'POST',
		'/api/logout',
		async () => {
			const response = jsonResponse(createSuccessResponse({ success: true }));
			addSessionClearCookie(response);
			return response;
		},
		false,
	);

	router.add(
		'GET',
		'/api/me',
		async (_request: Request, _env: Env, user: ServerUser /* THIS is the user from the cookie */) => {
			// Prepare client-safe user data
			const clientUser: CommonUser = {
				username: user.username,
				isAuthenticated: user.isAuthenticated,
				id: user.id,
			};

			return jsonResponse(createSuccessResponse(clientUser));
		},
		true, // Requires authentication
	);

	router.add(
		'GET',
		'/api/me/calendar-url',
		async (request, env, authenticatedUser) => {
			try {
				const userJson = await env.HAPPENINGS.get(`user:${authenticatedUser.username}`);
				if (!userJson) {
					return jsonResponse(createErrorResponse('User not found', null, 404));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & { calendarToken?: string };
				if (!storedUser.calendarToken) {
					return jsonResponse(createErrorResponse('Calendar token not found', null, 404));
				}

				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const calendarUrl = `${baseUrl}/api/calendar/${storedUser.calendarToken}.ics`;

				return jsonResponse(createSuccessResponse({ calendarUrl }));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to retrieve calendar URL', error));
			}
		},
		true,
	);

	router.add(
		'POST',
		'/api/me/regenerate-calendar-token',
		async (request, env, authenticatedUser) => {
			try {
				const userKey = `user:${authenticatedUser.username}`;
				const userJson = await env.HAPPENINGS.get(userKey);
				if (!userJson) {
					return jsonResponse(createErrorResponse('User not found', null, 404));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & { password?: string; calendarToken?: string };
				if (storedUser.calendarToken) {
					await env.HAPPENINGS.delete(`token:${storedUser.calendarToken}`);
				}

				const newCalendarToken = uuidv4();
				const newTokenKey = `token:${newCalendarToken}`;
				const updatedUser = { ...storedUser, calendarToken: newCalendarToken };

				await env.HAPPENINGS.put(userKey, JSON.stringify(updatedUser));
				await env.HAPPENINGS.put(newTokenKey, authenticatedUser.username);

				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const newCalendarUrl = `${baseUrl}/api/calendar/${newCalendarToken}.ics`;

				return jsonResponse(createSuccessResponse({ calendarUrl: newCalendarUrl }));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to regenerate calendar token', error));
			}
		},
		true,
	);

	router.add(
		'DELETE',
		'/api/account',
		async (request, env, authenticatedUser) => {
			try {
				const userKey = `user:${authenticatedUser.username}`;
				const userJson = await env.HAPPENINGS.get(userKey);
				await env.HAPPENINGS.delete(userKey);
				const linkService = new KVLinkService(env.HAPPENINGS, authenticatedUser);
				await linkService.clearAll();
				if (userJson) {
					try {
						const storedUser = JSON.parse(userJson) as ServerUser & { calendarToken?: string };
						if (storedUser.calendarToken) {
							await env.HAPPENINGS.delete(`token:${storedUser.calendarToken}`);
						}
					} catch (parseError) {
						console.error('Error parsing user data during account deletion:', parseError);
					}
				}
				const response = jsonResponse(createSuccessResponse({ success: true }));
				addSessionClearCookie(response);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to delete account', error));
			}
		},
		true,
	);

	return router;
}

/**
 * Adds a Set-Cookie header to the given Response to clear the session cookie.
 * @param response The Response object to modify.
 */
const addSessionClearCookie = (response: Response): void => {
	response.headers.set('Set-Cookie', 'happenings_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
};
