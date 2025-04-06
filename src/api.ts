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
dayjs.extend(customParseFormat);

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

// Helper function to generate ICS content using ical-generator and dayjs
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
			// Combine start date and time if startTime exists
			const startStringToParse = startTime ? `${startDate} ${startTime}` : startDate;
			const parsedStart = dayjs(startStringToParse);

			if (parsedStart.isValid()) {
				startDateTime = parsedStart.toDate();
				isAllDay = !startTime; // Event is all-day if no specific startTime was provided
			} else {
				console.warn(`[generateICS] Failed to parse start date/time for ${entry.url}: Date='${startDate}', Time='${startTime}'`);
				return; // Cannot create event without valid start
			}

			// --- Construct End Date/Time (if applicable) ---
			if (endDate || endTime) {
				// Use endDate if provided, otherwise use startDate
				const datePartForEnd = endDate || startDate;
				// Use endTime if provided, otherwise use startTime (if it existed) or default to end of start day if truly all day
				// If it's not all-day but only startTime is known, we can't assume an end time.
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
					// For all-day ranges, the end date in iCal is exclusive, so add 1 day
					const parsedEnd = dayjs(datePartForEnd).add(1, 'day');
					if (parsedEnd.isValid() && parsedEnd.isAfter(parsedStart)) {
						endDateTime = parsedEnd.toDate(); // End is the start of the next day for all-day ranges
					}
				}
			}
			// If only start time is known (not allDay, no endTime), endDateTime remains null (ical-generator handles duration)

			// Build description (existing logic)
			const descriptionLines: string[] = [];
			if (entry.details.description) descriptionLines.push(entry.details.description);
			if (entry.details.price) descriptionLines.push(`Price: ${entry.details.price}`);
			if (entry.details.organizer) descriptionLines.push(`Organizer: ${entry.details.organizer}`);
			descriptionLines.push(`Link: ${entry.url}`);

			calendar.createEvent({
				id: `happening-${entry.url}`,
				start: startDateTime, // Use constructed start Date object
				end: endDateTime, // Use constructed end Date object (or null)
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
}

export function createApiRouter(env: Env, user: ServerUser): Router {
	const links = new KVLinkService(env.HAPPENINGS, user);
	const router = new Router();

	// Modify jsonResponse to handle different content types
	const createResponse = (body: string, status = 200, contentType = 'application/json', extraHeaders = {}) =>
		new Response(body, {
			status,
			headers: {
				...corsHeaders,
				'Content-Type': contentType,
				...extraHeaders,
			},
		});

	// Update jsonResponse to use createResponse
	const jsonResponse = <T>(response: ApiResponse<T>) =>
		createResponse(JSON.stringify(response), 'status' in response ? response.status : 200);

	// Handle CORS preflight
	// The handler signature doesn't need user, but Router.add expects it
	// Provide a dummy handler or adjust Router if many routes are public
	router.add('OPTIONS', '/api/*', async () => new Response(null, { headers: corsHeaders }), false); // Mark as not requiring auth

	// GET /api/happenings (Requires Auth)
	router.add(
		'GET',
		'/api/happenings',
		async () => {
			// Remove explicit auth check - handled by router
			try {
				const entries: LinkEntry[] = await links.getLinks();
				return jsonResponse(createSuccessResponse(entries));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to fetch events', error));
			}
		},
		true,
	); // Mark as requiring auth

	// POST /api/happenings (Requires Auth)
	router.add(
		'POST',
		'/api/happenings',
		async (request) => {
			// Remove explicit auth check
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
		},
		true,
	); // Mark as requiring auth

	// POST /api/happenings/analyze (Requires Auth)
	router.add(
		'POST',
		'/api/happenings/analyze',
		async (request) => {
			// Remove explicit auth check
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
		},
		true,
	); // Mark as requiring auth

	// DELETE /api/happenings (Requires Auth)
	router.add(
		'DELETE',
		'/api/happenings',
		async (request) => {
			// Remove explicit auth check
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
		},
		true,
	); // Mark as requiring auth

	// POST /api/happenings/clear (Requires Auth)
	router.add(
		'POST',
		'/api/happenings/clear',
		async () => {
			// Remove explicit auth check
			try {
				const data = await links.clearAll();
				return jsonResponse(createSuccessResponse(data));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to clear events', error));
			}
		},
		true,
	); // Mark as requiring auth

	// POST /api/happenings/force-clear (No Auth)
	router.add(
		'POST',
		'/api/happenings/force-clear',
		async () => {
			// Keep no auth check here - intended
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
	); // Mark as NOT requiring auth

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

	// PATCH /api/happenings (Requires Auth)
	router.add(
		'PATCH',
		'/api/happenings',
		async (request) => {
			// Remove explicit auth check
			try {
				const body = (await request.json()) as UpdateRequest;
				if (!body.url || !body.updates) {
					return jsonResponse(createErrorResponse('Missing url or updates', null, 400));
				}

				const entries: LinkEntry[] = await links.getLinks(); // Uses the user context passed to KVLinkService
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
		},
		true,
	); // Mark as requiring auth

	// GET /api/proxy (No Auth)
	router.add(
		'GET',
		'/api/proxy',
		async (request) => {
			const url = new URL(request.url);
			const urlParam = url.searchParams.get('url');
			if (!urlParam || !isValidUrl(urlParam)) {
				return createResponse('Missing or invalid URL parameter', 400, 'text/plain');
			}

			// Dynamically determine the Referer based on the proxied URL's origin
			let referer = '';
			try {
				const proxiedOrigin = new URL(urlParam).origin;
				// Ensure the origin is http or https before setting it as referer
				if (proxiedOrigin.startsWith('http')) {
					referer = proxiedOrigin + '/'; // Add trailing slash, common practice
				}
			} catch (e) {
				console.warn(`[Proxy] Failed to parse origin from proxied URL: ${urlParam}`, e);
				// Fallback: Don't send a Referer header if parsing fails
			}

			console.log(`[Proxy] Fetching: ${urlParam}, Referer: ${referer || 'None'}`);

			// Fetch the image from the external URL
			const imageResp = await fetch(urlParam, {
				headers: {
					// Use a standard browser User-Agent
					'User-Agent':
						'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
					// Only include Referer if we successfully determined it
					...(referer && { Referer: referer }),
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
		},
		false,
	); // Mark as NOT requiring auth

	// GET /api/calendar/:token.ics (No Cookie Auth - Token is Auth)
	router.add(
		'GET',
		'/api/calendar/:token.ics',
		async (request) => {
			// Extract token from the URL path
			const url = new URL(request.url);
			const match = url.pathname.match(/^\/api\/calendar\/(.+)\.ics$/);
			const token = match ? match[1] : null;

			if (!token) {
				return createResponse('Invalid calendar URL format.', 400, 'text/plain');
			}

			try {
				// Look up username by token
				const tokenKey = `token:${token}`;
				const username = await env.HAPPENINGS.get(tokenKey);

				if (!username) {
					return createResponse('Invalid or expired calendar token.', 404, 'text/plain');
				}

				// Fetch links for the user identified by the token
				// We need to manually create a user object for the link service
				const calendarUser: ServerUser = { id: username, username: username, isAuthenticated: true }; // Construct a minimal user
				const userLinks = new KVLinkService(env.HAPPENINGS, calendarUser);
				const entries = await userLinks.getLinks();

				const icsContent = generateICS(entries);
				return createResponse(icsContent, 200, 'text/calendar', {
					// Remove Content-Disposition to encourage subscription over download
					// 'Content-Disposition': 'attachment; filename="happenings.ics"',
					'Cache-Control': 'no-cache, no-store, must-revalidate', // Ensure fresh data
					Pragma: 'no-cache',
					Expires: '0',
				});
			} catch (error) {
				console.error(`[ICS Generation Error] Token: ${token}`, error);
				return createResponse('Failed to generate calendar file.', 500, 'text/plain');
			}
		},
		false,
	); // Mark as NOT requiring cookie auth

	// Auth endpoints (No Auth needed for login/register itself)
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
					return jsonResponse(
						createErrorResponse('Invalid username format. Use 3-20 lowercase alphanumeric characters or hyphens.', null, 400),
					);
				}

				if (!isValidEmojiPassword(password)) {
					return jsonResponse(createErrorResponse('Invalid password. Use 1-5 emoji characters.', null, 400));
				}

				// Check if user exists
				const userKey = `user:${username}`;
				const existingUser = await env.HAPPENINGS.get(userKey);
				if (existingUser) {
					return jsonResponse(createErrorResponse('Username already taken', null, 409));
				}

				// Generate calendar token
				const calendarToken = uuidv4(); // Generate a unique token
				const tokenKey = `token:${calendarToken}`;

				// Create new user object including the token
				const newUser: ServerUser & { password: string; calendarToken: string } = {
					id: username,
					username,
					password, // Store password hash in real app
					isAuthenticated: true,
					calendarToken: calendarToken, // Store the token
				};

				// Store user data and token lookup atomically if possible, or sequentially
				await env.HAPPENINGS.put(userKey, JSON.stringify(newUser));
				await env.HAPPENINGS.put(tokenKey, username); // Map token back to username

				// Create simple session value (excluding password and token)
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
	); // Mark as NOT requiring auth

	router.add(
		'POST',
		'/api/login',
		async (request) => {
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
		},
		false,
	); // Mark as NOT requiring auth

	// Logout requires auth conceptually, but implementation clears cookie regardless
	// Let's keep it simple and not require auth for the endpoint itself
	router.add(
		'POST',
		'/api/logout',
		async () => {
			const response = jsonResponse(createSuccessResponse({ success: true }));
			addSessionClearCookie(response);
			return response;
		},
		false,
	); // Mark as NOT requiring auth

	// GET /api/me (Requires Auth)
	router.add(
		'GET',
		'/api/me',
		async () => {
			// Remove explicit auth check
			const clientUser: CommonUser = {
				username: user.username,
				isAuthenticated: user.isAuthenticated,
				id: user.id,
			};
			return jsonResponse(createSuccessResponse(clientUser));
		},
		true,
	); // Mark as requiring auth

	// GET /api/me/calendar-url (Requires Auth)
	// New endpoint to get the user's calendar URL
	router.add(
		'GET',
		'/api/me/calendar-url',
		async (request, env, authenticatedUser) => {
			// authenticatedUser is passed by the modified router
			try {
				const userJson = await env.HAPPENINGS.get(`user:${authenticatedUser.username}`);
				if (!userJson) {
					return jsonResponse(createErrorResponse('User not found', null, 404));
				}
				const storedUser = JSON.parse(userJson) as ServerUser & { calendarToken?: string };

				if (!storedUser.calendarToken) {
					// Handle case where token might be missing (e.g., older user)
					// Optionally generate one here, or return an error/specific state
					return jsonResponse(createErrorResponse('Calendar token not found for user.', null, 404));
				}

				// Construct the full URL - replace with your actual domain in production
				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const calendarUrl = `${baseUrl}/api/calendar/${storedUser.calendarToken}.ics`;

				return jsonResponse(createSuccessResponse({ calendarUrl }));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to retrieve calendar URL', error));
			}
		},
		true,
	); // Requires auth

	// POST /api/me/regenerate-calendar-token (Requires Auth)
	// New endpoint to regenerate the token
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

				// Delete old token lookup key if it exists
				if (storedUser.calendarToken) {
					await env.HAPPENINGS.delete(`token:${storedUser.calendarToken}`);
				}

				// Generate new token
				const newCalendarToken = uuidv4();
				const newTokenKey = `token:${newCalendarToken}`;

				// Update user record with new token
				const updatedUser = { ...storedUser, calendarToken: newCalendarToken };
				await env.HAPPENINGS.put(userKey, JSON.stringify(updatedUser));

				// Add new token lookup key
				await env.HAPPENINGS.put(newTokenKey, authenticatedUser.username);

				// Construct the new full URL
				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const newCalendarUrl = `${baseUrl}/api/calendar/${newCalendarToken}.ics`;

				return jsonResponse(createSuccessResponse({ calendarUrl: newCalendarUrl }));
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to regenerate calendar token', error));
			}
		},
		true,
	); // Requires auth

	// DELETE /api/account (Requires Auth)
	router.add(
		'DELETE',
		'/api/account',
		async (request, env, authenticatedUser) => {
			// Remove explicit auth check - Handled by router
			try {
				const userKey = `user:${authenticatedUser.username}`;
				// Get user data to find the token before deleting
				const userJson = await env.HAPPENINGS.get(userKey);

				// Delete user data
				await env.HAPPENINGS.delete(userKey);

				// Delete user's links (KVLinkService uses user context)
				// Need to instantiate with the specific user being deleted
				const linkService = new KVLinkService(env.HAPPENINGS, authenticatedUser);
				await linkService.clearAll();

				// Delete token lookup key if user had one
				if (userJson) {
					try {
						const storedUser = JSON.parse(userJson) as ServerUser & { calendarToken?: string };
						if (storedUser.calendarToken) {
							await env.HAPPENINGS.delete(`token:${storedUser.calendarToken}`);
						}
					} catch (parseError) {
						console.error('Error parsing user data during account deletion for token cleanup:', parseError);
					}
				}

				// Clear session cookie
				const response = jsonResponse(createSuccessResponse({ success: true }));
				addSessionClearCookie(response);

				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse('Failed to delete account', error));
			}
		},
		true,
	); // Mark as requiring auth

	return router;
}

// Helper function to add the session clearing cookie header
const addSessionClearCookie = (response: Response): void => {
	response.headers.set('Set-Cookie', 'happenings_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
};
