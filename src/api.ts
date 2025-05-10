import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { isValidUrl } from '../common/utils/url-utils';
import type { LinkEntry, EntryDetails, User as CommonUser } from '../common/types';
import { createSessionValue, isValidEmojiPassword, isValidUsername, type User as ServerUser } from './utils/auth-utils';
import { v4 as uuidv4 } from 'uuid';
import ical from 'ical-generator';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import utc from 'dayjs/plugin/utc';
import timezonePlugin from 'dayjs/plugin/timezone';
import { decodeHTML } from 'entities';
dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

interface UrlRequest {
	url?: string;
	dataUrl?: string;
	filename?: string;
	key?: string;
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
	// Log the original error if it's an Error instance, otherwise log the error object itself.
	// This helps in distinguishing between caught exceptions and other error-like objects.
	if (error instanceof Error) {
		console.error(`${message}:`, error.message, error.stack);
	} else {
		console.error(`${message}:`, error);
	}
	return {
		success: false,
		error: {
			message,
			// Provide more structured details if the error is an instance of Error
			details: error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error',
		},
		status,
	};
};

const createSuccessResponse = <T>(data: T): ApiSuccess<T> => ({
	success: true,
	data,
});

/** Custom error class for validation failures. */
class ValidationError extends Error {
	status: number;
	constructor(message: string, status: number) {
		super(message);
		this.name = 'ValidationError';
		this.status = status;
	}
}

/**
 * Validates the request body for adding a new link.
 * Ensures the presence and validity of the 'url' property.
 * @param request The incoming Request object.
 * @returns A promise resolving to the decoded URL string.
 * @throws {ValidationError} If validation fails or the request body is invalid.
 */
const validateAddRequest = async (request: Request): Promise<string> => {
	try {
		const body = (await request.json()) as UrlRequest;
		if (!body.url) {
			throw new ValidationError('URL is required', 400);
		}

		const decodedUrl = decodeURIComponent(body.url);
		if (!isValidUrl(decodedUrl)) {
			throw new ValidationError('Invalid URL format', 400);
		}
		return decodedUrl;
	} catch (error) {
		if (error instanceof ValidationError) {
			throw error; // Re-throw known validation errors
		}
		// Log and wrap other errors (e.g., JSON parsing) as a ValidationError
		console.error('Request body processing error during validation:', error);
		throw new ValidationError('Invalid request body', 400);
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
		prodId: '-//happenings.now//Happenings//EN',
	});

	entries
		// Ensure details and startDate are present for calendar entry
		.filter((entry): entry is LinkEntry & { details: Required<Pick<EntryDetails, 'title' | 'startDate'>> } =>
			Boolean(entry.details?.title && entry.details?.startDate),
		)
		.forEach((entry) => {
			// Retrieve timezone, default to UTC if missing
			const eventTimezone = entry.details.timezone || 'UTC';
			const { startDate, startTime, endDate, endTime } = entry.details;
			let startDateTime: Date | null = null;
			let endDateTime: Date | null = null;
			let isAllDay = true;

			// --- Construct Start Date/Time ---
			// Define formats for parsing
			const dateTimeFormat = 'YYYY-MM-DD hh:mm A';
			const dateFormat = 'YYYY-MM-DD';

			const startStringToParse = startTime ? `${startDate} ${startTime}` : startDate;
			const startFormat = startTime ? dateTimeFormat : dateFormat;

			// Parse using the specific event timezone
			const parsedStart = dayjs.tz(startStringToParse, startFormat, eventTimezone);

			if (parsedStart.isValid()) {
				startDateTime = parsedStart.toDate(); // Convert timezone-aware Dayjs object to standard Date (UTC)
				isAllDay = !startTime;
			} else {
				console.warn(`[generateICS] Failed to parse start date/time for ${entry.url}: Date='${startDate}', Time='${startTime}'`);
				return;
			}

			const parsedStartTime = startDateTime ? dayjs(startDateTime).tz(eventTimezone) : null;
			let potentialParsedEnd: dayjs.Dayjs | null = null;

			if (parsedStartTime && (endDate || endTime)) {
				const finalEndDateStr = endDate || startDate;
				const finalEndTimeStr = isAllDay ? null : endTime || startTime;
				const formatToUse = isAllDay ? dateFormat : dateTimeFormat;
				const stringToParse = finalEndTimeStr ? `${finalEndDateStr} ${finalEndTimeStr}` : finalEndDateStr;

				const parsedEndAttempt = dayjs.tz(stringToParse, formatToUse, eventTimezone);

				if (parsedEndAttempt.isValid()) {
					potentialParsedEnd = isAllDay ? parsedEndAttempt.add(1, 'day') : parsedEndAttempt;
				} else {
					console.warn(
						`[generateICS] Failed to parse end date/time string: "${stringToParse}" with format "${formatToUse}" for ${entry.url}.`,
					);
				}
			}

			// Validate and assign final endDateTime
			if (potentialParsedEnd && parsedStartTime && potentialParsedEnd.isAfter(parsedStartTime)) {
				endDateTime = potentialParsedEnd.toDate();
			} else if (potentialParsedEnd) {
				// Log if parsing succeeded but validation failed
				console.warn(
					`[generateICS] Calculated end time (${potentialParsedEnd.toISOString()}) is not after start time (${parsedStartTime?.toISOString()}) for ${entry.url}. EndDateTime omitted.`,
				);
			}
			// If potentialParsedEnd is null or validation fails, endDateTime remains null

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
	IMAGE_BUCKET: R2Bucket;
	PUBLIC_WORKER_URL: string;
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
	const globalLinks = new KVLinkService(env.HAPPENINGS, { id: 'anonymous', username: 'anonymous', isAuthenticated: false });

	/** Helper to create a standard Response object with CORS headers. */
	const createResponse = (body: string | null | ArrayBuffer, status = 200, contentType = 'application/json', extraHeaders = {}) =>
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
			const startTime = Date.now();
			console.log(`[upload-image] Received request: ${request.method} ${request.url}`);
			console.log(
				`[upload-image] Headers: Content-Type='${request.headers.get('Content-Type')}', X-Filename='${request.headers.get('X-Filename')}', Content-Length='${request.headers.get('Content-Length')}'`,
			);

			try {
				const filenameHeader = request.headers.get('X-Filename');
				const filename = filenameHeader ? decodeURIComponent(filenameHeader) : `upload-${uuidv4()}`;
				const contentType = request.headers.get('Content-Type') || 'application/octet-stream'; // Use octet-stream as a fallback

				if (!request.body) {
					console.error('[upload-image] Error: Request body is missing.');
					return jsonResponse(createErrorResponse('Missing image data in request body', null, 400));
				}
				console.log('[upload-image] Request body is present.');

				// Generate a unique key for R2
				const nameParts = filename.split('.');
				const fileExtension = nameParts.length > 1 ? nameParts.pop()?.toLowerCase() : 'bin'; // Default to 'bin' if no extension
				const objectKey = `uploads/${uuidv4()}.${fileExtension}`;

				console.log(`[upload-image] Attempting R2 put: key='${objectKey}', contentType='${contentType}', filename='${filename}'`);

				// Upload to R2
				const r2Object = await env.IMAGE_BUCKET.put(objectKey, request.body, {
					httpMetadata: { contentType },
					customMetadata: { filename }, // Store original filename
				});

				const duration = Date.now() - startTime;
				console.log(
					`[upload-image] Successfully uploaded to R2: key='${objectKey}', ETag='${r2Object?.httpEtag}', Size='${r2Object?.size}'. Took ${duration}ms.`,
				);

				// Return the key to the client
				return jsonResponse(createSuccessResponse({ key: objectKey }), 201);
			} catch (error: unknown) {
				const duration = Date.now() - startTime;
				console.error(`[upload-image] Failed after ${duration}ms. Error:`, error instanceof Error ? error.stack : error);
				return jsonResponse(createErrorResponse('Failed to upload image', error));
			}
		},
		true,
	);

	// Endpoint to trigger analysis of an image stored in R2 (using its key)
	router.add(
		'POST',
		'/api/happenings/analyze-photo',
		async (request, env) => {
			try {
				const body = (await request.json()) as UrlRequest;
				const { key, filename } = body; // Expect R2 key now

				if (!key) {
					return jsonResponse(createErrorResponse('Missing R2 object key', null, 400));
				}

				// Construct the URL pointing to our new image serving endpoint
				const requestUrl = new URL(request.url);
				// Use the request's origin for local development, otherwise use the configured public URL
				const baseUrl =
					requestUrl.hostname === 'localhost' || requestUrl.hostname === '127.0.0.1' ? requestUrl.origin : env.PUBLIC_WORKER_URL;
				// Construct the URL pointing to the direct image serving route in src/index.ts
				const imageUrl = `${baseUrl}/images/${key}`; // Use /images/ NOT /api/images/

				console.log(`[analyze-photo] Base URL determined as: ${baseUrl}`);
				console.log(`[analyze-photo] Constructed Image URL for AI: ${imageUrl}`);

				// 1. Parse details using the R2 URL
				const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
				const visitorTimezone = request.headers.get('X-Client-Timezone') || undefined;
				// We need to modify parseEventDetailsFromPhotoUrl to accept a URL
				const details: EntryDetails | null = await ai.parseEventDetailsFromPhotoUrl(imageUrl, filename, visitorTimezone);

				// 2. Validate details
				if (!details || !details.title || !details.date) {
					// Keep validation
					console.warn('Photo analysis failed or returned insufficient details', { r2Key: key, filename, details });
					// Delete the failed R2 object
					await env.IMAGE_BUCKET.delete(key);

					return jsonResponse(createErrorResponse('Failed to analyze photo details sufficiently', null, 422));
				}

				// 3. Ensure the public image URL is used for the event's main URL, preview, and image fields
				details.url = imageUrl; // Use the direct R2 public URL as the primary link for this photo-based entry
				details.previewThumbnail = imageUrl; // Use the same URL for the thumbnail
				details.image = imageUrl; // Explicitly set the image field to the R2 URL for preview button
				// Prioritize AI-detected timezone, fallback to visitor's timezone
				details.timezone = details.timezone || visitorTimezone;

				// 4. Add link using the image URL and parsed/updated details
				const newEntry = await links.addLink(imageUrl, details); // Use imageUrl as the key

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
		true,
	);

	router.add(
		'POST',
		'/api/happenings/analyze', // Keep the original endpoint for URLs
		async (request) => {
			let validatedUrl: string;
			try {
				validatedUrl = await validateAddRequest(request);
			} catch (error) {
				if (error instanceof ValidationError) {
					return jsonResponse(createErrorResponse(error.message, error, error.status));
				}
				// Fallback for unexpected errors from validateAddRequest, though it tries to wrap them
				return jsonResponse(createErrorResponse('Failed to validate request', error));
			}

			try {
				// 1. Parse details first
				const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
				const visitorTimezone = request.headers.get('X-Client-Timezone') || undefined;
				const details: EntryDetails | null = await ai.parseEventDetails(validatedUrl, visitorTimezone);

				// 2. Validate details - Fail if insufficient before creating DB entry
				if (!details || !details.title || !details.date) {
					console.warn('Analysis failed or returned insufficient details, no entry created.', { url: validatedUrl, details });
					// Return a specific error indicating analysis failure
					return jsonResponse(createErrorResponse('Failed to analyze event details sufficiently', null, 422)); // 422 Unprocessable Entity
				}

				// 3. Prioritize AI-detected timezone, fallback to visitor's timezone
				details.timezone = details.timezone || visitorTimezone;

				// 4. Add link with details only if analysis succeeded
				// It should handle duplicate checks internally based on URL.
				const newEntry = await links.addLink(validatedUrl, details);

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
			const requestUrl = new URL(request.url);
			const targetUrlParam = requestUrl.searchParams.get('url');

			// Consolidated Validation
			if (!targetUrlParam) {
				return jsonResponse(createErrorResponse('Missing URL parameter', null, 400));
			}
			const targetUrl = decodeHTML(targetUrlParam);
			if (!isValidUrl(targetUrl)) {
				return jsonResponse(createErrorResponse('Invalid URL format', null, 400));
			}

			// Prepare headers - TODO: Maybe there's a better way to do this than hardcoding?
			const fetchHeaders = new Headers({
				'User-Agent':
					'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
			});
			// Set Referer if possible
			try {
				const { origin } = new URL(targetUrl);
				// Ensure origin is http/https to avoid errors with data URLs or other schemes
				if (origin.startsWith('http')) {
					fetchHeaders.set('Referer', origin + '/');
				}
			} catch (e) {
				// Log if URL parsing fails for Referer, but proceed without it.
				console.warn(`[Proxy] Could not set Referer for URL (${targetUrl}): ${e instanceof Error ? e.message : String(e)}`);
			}

			try {
				console.log(`[Proxy] Fetching: ${targetUrl}`);
				const response = await fetch(targetUrl, { headers: fetchHeaders });

				// Handle failed fetches directly
				if (!response.ok) {
					console.error(`[Proxy] Failed fetch for ${targetUrl}: Status ${response.status}`);
					return new Response(`Proxy failed to fetch resource: ${response.status}`, {
						// Slightly clearer error message
						status: response.status,
						headers: { ...corsHeaders, 'Content-Type': 'text/plain' },
					});
				}

				// Process successful response
				const responseHeaders = new Headers(response.headers);
				Object.entries(corsHeaders).forEach(([key, value]) => responseHeaders.set(key, value));
				responseHeaders.set('Cache-Control', 'public, max-age=604800'); // 1 week cache
				// Ensure Content-Type only if missing (original logic is fine, default to octet-stream)
				if (!responseHeaders.has('Content-Type')) {
					responseHeaders.set('Content-Type', 'application/octet-stream');
				}

				return new Response(response.body, {
					status: response.status,
					statusText: response.statusText,
					headers: responseHeaders,
				});
			} catch (error) {
				console.error(`[Proxy] Network error fetching ${targetUrl}:`, error);
				// Use the existing error helper for consistency
				return jsonResponse(createErrorResponse('Proxy fetch network error', error));
			}
		},
		false, // No authentication needed
	);

	router.add(
		'GET',
		'/api/favicon',
		async (request: Request, _env: Env, _user: ServerUser, _params?: Record<string, string>) => {
			const url = new URL(request.url);
			const domain = url.searchParams.get('domain');
			if (!domain) return jsonResponse(createErrorResponse('Missing domain', null, 400));
			const decDomain = decodeURIComponent(domain);

			const cachedUrl = await globalLinks.getFavicon(decDomain);
			if (cachedUrl) {
				const m = cachedUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
				if (m) {
					const s = atob(m[2]);
					const b = new Uint8Array(s.length);
					for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
					return createResponse(b.buffer, 200, m[1], { 'Cache-Control': 'public,max-age=2592000' }); // 30 days
				}
			}

			let res = await fetch(`https://icons.duckduckgo.com/ip3/${decDomain}.ico`).catch(() => null);
			if (!res || !res.ok) res = await fetch(`https://www.google.com/s2/favicons?sz=32&domain_url=${decDomain}`).catch(() => null);

			if (!res || !res.ok) {
				// Both failed, return transparent PNG
				const s = atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
				const b = new Uint8Array(s.length);
				for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
				// Do not store "not found" in KV, only HTTP cache it.
				return createResponse(b.buffer, 200, 'image/png', { 'Cache-Control': 'public,max-age=86400' }); // Cache "not found" for 1 day
			}

			// Store the favicon in KV as base64
			const buffer = await res.arrayBuffer();
			const ct = res.headers.get('Content-Type') || 'image/x-icon';
			const u8 = new Uint8Array(buffer);
			let bin = "";
			for (let i = 0; i < u8.length; i++) {
				bin += String.fromCharCode(u8[i]);
			}
			const dataUrl = `data:${ct};base64,${btoa(bin)}`;
			await globalLinks.setFavicon(decDomain, dataUrl); // Await the KV put operation
			return createResponse(buffer, 200, ct, { 'Cache-Control': 'public,max-age=2592000' }); // 30 days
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

				// A user has one calendar token at a time
				// TODO: There might be a reason why we shouldn't use the username as plain text
				// and instead maybe use a UUID as the id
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
