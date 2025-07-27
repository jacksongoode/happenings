import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import timezonePlugin from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { decodeHTML } from "entities";
import ical, { ICalCalendarMethod } from "ical-generator";
import { v4 as uuidv4 } from "uuid";
import type {
	User as CommonUser,
	EntryDetails,
	LinkEntry,
} from "../common/types";
import {
	getMimeTypeExtension,
	isDirectImageUrl,
	isValidUrl,
} from "../common/utils/url-utils";
import { Router } from "./router";
import { EventParserService } from "./services/ai";
import { KVLinkService } from "./services/links";
import {
	createSessionValue,
	isValidEmojiPassword,
	isValidUsername,
	type User as ServerUser,
} from "./utils/auth-utils";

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
	"Access-Control-Allow-Origin": "*", // Consider restricting in production
	"Access-Control-Allow-Methods": "GET,POST,DELETE,PATCH,OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type",
};

// Error handling utilities
const createErrorResponse = (
	message: string,
	error: unknown,
	status = 500,
): ApiError => {
	console.error(`${message}:`, error instanceof Error ? error.stack : error);
	return {
		success: false,
		error: {
			message,
			details:
				error instanceof Error
					? `${error.name}: ${error.message}`
					: "Unknown error",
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
		this.name = "ValidationError";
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
		if (!body.url) throw new ValidationError("URL is required", 400);

		const decodedUrl = decodeURIComponent(body.url);
		if (!isValidUrl(decodedUrl))
			throw new ValidationError("Invalid URL format", 400);
		return decodedUrl;
	} catch (error) {
		if (error instanceof ValidationError) throw error;
		console.error("Request body processing error during validation:", error);
		throw new ValidationError("Invalid request body", 400);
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
		name: "Happenings",
		prodId: "-//happenings.now//Happenings//EN",
		method: ICalCalendarMethod.PUBLISH,
	});
	calendar.scale("GREGORIAN");

	entries
		// Ensure details and startDate are present for calendar entry
		.filter(
			(
				entry,
			): entry is LinkEntry & {
				details: Required<Pick<EntryDetails, "title" | "startDate">>;
			} => Boolean(entry.details?.title && entry.details?.startDate),
		)
		.forEach((entry) => {
			const eventTimezone = entry.details.timezone || "UTC";
			const { startDate, startTime, endDate, endTime } = entry.details;
			const isAllDay = !startTime;

			const dateTimeFormat = "YYYY-MM-DD hh:mm A";
			const dateFormat = "YYYY-MM-DD";

			const startStringToParse = startTime
				? `${startDate} ${startTime}`
				: startDate;
			const startFormat = startTime ? dateTimeFormat : dateFormat;

			const parsedStartDayjs = dayjs.tz(
				startStringToParse,
				startFormat,
				eventTimezone,
			);
			if (!parsedStartDayjs.isValid()) return;

			let parsedEndDayjs: dayjs.Dayjs | null = null;
			if (endDate || endTime) {
				const finalEndDateStr = endDate || startDate;
				const finalEndTimeStr = isAllDay ? null : endTime || startTime;
				const formatToUse = isAllDay ? dateFormat : dateTimeFormat;
				const stringToParse = finalEndTimeStr
					? `${finalEndDateStr} ${finalEndTimeStr}`
					: finalEndDateStr;

				const parsedEndAttempt = dayjs.tz(
					stringToParse,
					formatToUse,
					eventTimezone,
				);
				if (
					parsedEndAttempt.isValid() &&
					parsedEndAttempt.isAfter(parsedStartDayjs)
				) {
					parsedEndDayjs = isAllDay
						? parsedEndAttempt.add(1, "day")
						: parsedEndAttempt;
				}
			}

			const descriptionLines: string[] = [];
			if (entry.details.description)
				descriptionLines.push(entry.details.description);
			if (entry.details.price)
				descriptionLines.push(`Price: ${entry.details.price}`);
			if (entry.details.organizer)
				descriptionLines.push(`Organizer: ${entry.details.organizer}`);
			descriptionLines.push(`Link: ${entry.url}`);

			const eventData: any = {
				id: `happening-${entry.id}`,
				start: parsedStartDayjs,
				summary: entry.details.title,
				description: descriptionLines.join(" - "),
				location: entry.details.location || undefined,
				url: entry.url,
				allDay: isAllDay,
			};

			if (parsedEndDayjs) eventData.end = parsedEndDayjs;

			const calEvent = calendar.createEvent(eventData);
			if (entry.details.timezone) calEvent.timezone(entry.details.timezone);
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
	const linksService = new KVLinkService(env.HAPPENINGS, user);
	const eventParserServiceInstance = new EventParserService(
		env.GROQ_API_KEY,
		env.HAPPENINGS,
	);
	const router = new Router();
	const globalLinks = new KVLinkService(env.HAPPENINGS, {
		id: "anonymous",
		username: "anonymous",
		isAuthenticated: false,
	});

	/** Helper to create a standard Response object with CORS headers. */
	const createResponse = (
		body: string | null | ArrayBuffer,
		status = 200,
		contentType = "application/json",
		extraHeaders = {},
	) =>
		new Response(body, {
			status,
			headers: {
				...corsHeaders,
				...(contentType && { "Content-Type": contentType }),
				...extraHeaders,
			},
		});

	/** Helper to create a JSON response using the standardized ApiResponse format. */
	const jsonResponse = <T>(response: ApiResponse<T>, extraHeaders = {}) =>
		createResponse(
			JSON.stringify(response),
			"status" in response ? response.status : 200,
			"application/json",
			extraHeaders,
		);

	/** Helper to handle common error patterns */
	const handleCommonErrors = (error: unknown, defaultMessage: string) => {
		const errorMessage = error instanceof Error ? error.message : String(error);
		if (error instanceof ValidationError) {
			return jsonResponse(
				createErrorResponse(errorMessage, error, error.status),
			);
		}
		if (errorMessage === "Link already exists") {
			return jsonResponse(
				createErrorResponse(
					"This content appears to be a duplicate or already exists.",
					error,
					409,
				),
			);
		}
		return jsonResponse(createErrorResponse(defaultMessage, error));
	};

	type SourceInput =
		| { type: "url"; url: string }
		| { type: "r2Photo"; r2Key: string }
		| { type: "directPhotoUrl"; photoUrl: string; filename?: string };

	async function _processSourceAndCreateEntry(
		request: Request,
		eventParser: EventParserService,
		links: KVLinkService,
		currentEnv: Env,
		sourceInput: SourceInput,
	): Promise<LinkEntry> {
		const visitorTimezone =
			request.headers.get("X-Client-Timezone") || undefined;
		let details: EntryDetails | null = null;
		let entryPrimaryUrl: string;
		let isPhotoSource = false; // True if the source is r2Photo or directPhotoUrl

		switch (sourceInput.type) {
			case "r2Photo": {
				entryPrimaryUrl = `${currentEnv.PUBLIC_WORKER_URL}/images/${sourceInput.r2Key}`;
				const r2Filename = sourceInput.r2Key.substring(
					sourceInput.r2Key.lastIndexOf("/") + 1,
				);
				details = await eventParser.parseEventDetailsFromPhotoUrl(
					entryPrimaryUrl,
					r2Filename,
					visitorTimezone,
				);

				if (!details) {
					console.warn("R2 Photo analysis failed", {
						r2Key: sourceInput.r2Key,
						url: entryPrimaryUrl,
					});
					await currentEnv.IMAGE_BUCKET.delete(sourceInput.r2Key);
					throw new ValidationError(
						"Failed to analyze R2 photo details sufficiently",
						422,
					);
				}

				isPhotoSource = true;
				break;
			}

			case "directPhotoUrl": {
				// This case is hit if original input was a direct image URL, or a general URL that was identified as a direct image.
				entryPrimaryUrl = sourceInput.photoUrl;
				// sourceInput.filename might be undefined if this was a general URL identified as an image by the caller.
				const directPhotoFilename =
					sourceInput.filename ||
					entryPrimaryUrl.substring(entryPrimaryUrl.lastIndexOf("/") + 1);
				details = await eventParser.parseEventDetailsFromPhotoUrl(
					entryPrimaryUrl,
					directPhotoFilename,
					visitorTimezone,
				);

				if (!details) {
					console.warn("Direct photo URL analysis failed", {
						url: entryPrimaryUrl,
						filenameProvided: !!sourceInput.filename,
					});
					throw new ValidationError(
						"Failed to analyze direct photo URL details sufficiently",
						422,
					);
				}

				isPhotoSource = true;
				break;
			}

			case "url": // This case is hit only if the original input was a URL AND it was NOT a direct image URL (due to pre-filtering by the caller).
				entryPrimaryUrl = sourceInput.url;
				details = await eventParser.parseEventDetails(
					entryPrimaryUrl,
					visitorTimezone,
				);

				if (!details) {
					console.warn("URL analysis failed", { url: entryPrimaryUrl });
					throw new ValidationError(
						"Failed to analyze URL details sufficiently",
						422,
					);
				}

				break;

			default: {
				const unhandledSource: never = sourceInput; // Ensures all cases are handled at compile time
				console.error("Unhandled sourceInput type:", unhandledSource);
				throw new Error("Invalid source input type for analysis.");
			}
		}

		if (!details) {
			// This fallback should ideally not be reached if all cases above throw on parsing failure.
			console.error(
				"Critical: Details object is null after source processing without throwing an error.",
				{
					sourceInput,
					entryPrimaryUrl,
				},
			);
			throw new ValidationError(
				"Analysis resulted in no details due to an unexpected internal state.",
				500,
			);
		}

		// If the source was a photo type, set specific detail fields.
		if (isPhotoSource) {
			details.url = entryPrimaryUrl; // For photos, the event's canonical URL is the photo itself.
			details.previewThumbnail = entryPrimaryUrl;
			details.image = entryPrimaryUrl;
		}
		// For general webpages, details.url (from parsing) should be the page's URL,
		// and preview/image might be different (e.g., from meta tags).

		details.timezone = details.timezone || visitorTimezone;
		const newEntry = await links.addLink(entryPrimaryUrl, details);
		return newEntry;
	}

	router.add(
		"OPTIONS",
		"/api/*",
		async () => new Response(null, { headers: corsHeaders }),
		false,
	);

	router.add(
		"GET",
		"/api/happenings",
		async () => {
			const cacheHeaders = {
				"Cache-Control":
					"no-store, no-cache, must-revalidate, proxy-revalidate",
				Pragma: "no-cache",
				Expires: "0",
				"Surrogate-Control": "no-store",
			};
			try {
				const entries: LinkEntry[] = await linksService.getLinks();
				return jsonResponse(createSuccessResponse(entries), cacheHeaders);
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to fetch events", error),
					cacheHeaders,
				);
			}
		},
		true,
	);

	// Endpoint to upload image blob to R2
	router.add(
		"POST",
		"/api/happenings/upload-image",
		async (request, env) => {
			try {
				if (!request.body) {
					return jsonResponse(
						createErrorResponse(
							"Missing image data in request body",
							null,
							400,
						),
					);
				}

				const contentType = request.headers.get("Content-Type");
				const fileExtension = getMimeTypeExtension(contentType);
				const imageBuffer = await request.arrayBuffer();

				// Calculate MD5 hash of the image data
				const hashBuffer = await crypto.subtle.digest("MD5", imageBuffer);
				const hashArray = Array.from(new Uint8Array(hashBuffer));
				const fullHashHex = hashArray
					.map((b) => b.toString(16).padStart(2, "0"))
					.join("");
				const shortHashHex = fullHashHex.substring(0, 16);

				const hashBasedFilename = `${shortHashHex}.${fileExtension}`;
				const objectKey = `uploads/${hashBasedFilename}`;

				await env.IMAGE_BUCKET.put(objectKey, imageBuffer, {
					httpMetadata: {
						contentType: contentType || "application/octet-stream",
					},
					customMetadata: { filename: hashBasedFilename },
				});

				return jsonResponse(createSuccessResponse({ key: objectKey }), 201);
			} catch (error: unknown) {
				console.error(
					`Upload image failed. Error:`,
					error instanceof Error ? error.stack : error,
				);
				return jsonResponse(
					createErrorResponse("Failed to upload image", error),
				);
			}
		},
		true,
	);

	// Endpoint to trigger analysis of an image stored in R2 (using its key)
	router.add(
		"POST",
		"/api/happenings/analyze-photo",
		async (request, env) => {
			try {
				const body = (await request.json()) as UrlRequest;
				const { key, filename } = body; // Expect R2 key now

				if (!key) {
					return jsonResponse(
						createErrorResponse("Missing R2 object key", null, 400),
					);
				}

				const newEntry = await _processSourceAndCreateEntry(
					request,
					eventParserServiceInstance,
					linksService,
					env,
					{
						type: "r2Photo",
						r2Key: key,
						// r2Filename is derived from r2Key inside _processSourceAndCreateEntry
					},
				);
				return jsonResponse(createSuccessResponse(newEntry), 201);
			} catch (error) {
				return handleCommonErrors(
					error,
					"R2 Photo analysis or event creation failed",
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/analyze", // Keep the original endpoint for URLs
		async (request) => {
			let validatedUrl: string;
			try {
				validatedUrl = await validateAddRequest(request);
			} catch (error) {
				if (error instanceof ValidationError) {
					return jsonResponse(
						createErrorResponse(error.message, error, error.status),
					);
				}
				// Fallback for unexpected errors from validateAddRequest, though it tries to wrap them
				return jsonResponse(
					createErrorResponse("Failed to validate request", error),
				);
			}

			try {
				let sourceInput: SourceInput;
				if (isDirectImageUrl(validatedUrl)) {
					sourceInput = { type: "directPhotoUrl", photoUrl: validatedUrl };
				} else {
					sourceInput = { type: "url", url: validatedUrl };
				}
				const newEntry = await _processSourceAndCreateEntry(
					request,
					eventParserServiceInstance,
					linksService,
					env,
					sourceInput,
				);
				return jsonResponse(createSuccessResponse(newEntry), 201);
			} catch (error) {
				return handleCommonErrors(error, "Analysis or event creation failed");
			}
		},
		true,
	);

	router.add(
		"DELETE",
		"/api/happenings",
		async (request: Request) => {
			try {
				// Expect a body with an array of IDs
				const body = (await request.json()) as BatchDeleteRequest;
				const ids = body.ids;

				if (!ids || !Array.isArray(ids) || ids.length === 0) {
					return jsonResponse(
						createErrorResponse(
							"Missing or invalid IDs array in request body",
							null,
							400,
						),
					);
				}

				// Use the new batch delete method
				await linksService.deleteLinks(ids);
				return createResponse(null, 204, undefined); // Return 204 No Content
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to delete happenings", error),
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/clear",
		async () => {
			try {
				await linksService.clearAll();
				return createResponse(null, 204, undefined); // Return 204 No Content
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to clear events", error),
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/happenings/force-clear",
		async () => {
			try {
				await env.HAPPENINGS.delete("links");
				const list = await env.HAPPENINGS.list();
				await Promise.all(
					list.keys.map((key: { name: string }) =>
						env.HAPPENINGS.delete(key.name),
					),
				);

				const response = jsonResponse(
					createSuccessResponse({
						message: "Database completely reset",
					}),
				);
				addSessionClearCookie(response);
				return response;
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to force clear", error),
				);
			}
		},
		false,
	);

	router.add(
		"PATCH",
		"/api/happenings/:id",
		async (
			request: Request,
			_env: Env,
			_user: ServerUser,
			params: { id?: string } | undefined,
		) => {
			const id = params?.id;
			if (!id) {
				return jsonResponse(
					createErrorResponse("Missing happening ID", null, 400),
				);
			}

			try {
				const body = (await request.json()) as UpdateRequest;
				if (!body.updates) {
					return jsonResponse(
						createErrorResponse("Missing updates payload", null, 400),
					);
				}

				const updatedEntry = await linksService.updateLinkDetails(
					id,
					body.updates,
				);
				return jsonResponse(createSuccessResponse(updatedEntry));
			} catch (error) {
				const errorMessage =
					error instanceof Error ? error.message : String(error);
				const status = errorMessage.includes("not found") ? 404 : 500;
				const message = errorMessage.includes("not found")
					? "Event not found"
					: "Failed to update event";
				return jsonResponse(createErrorResponse(message, error, status));
			}
		},
		true,
	);

	router.add(
		"GET",
		"/api/proxy",
		async (request) => {
			const requestUrl = new URL(request.url);
			const targetUrlParam = requestUrl.searchParams.get("url");

			if (!targetUrlParam) {
				return jsonResponse(
					createErrorResponse("Missing URL parameter", null, 400),
				);
			}
			const targetUrl = decodeHTML(targetUrlParam);
			if (!isValidUrl(targetUrl)) {
				return jsonResponse(
					createErrorResponse("Invalid URL format", null, 400),
				);
			}

			// Prepare headers - TODO: Maybe there's a better way to do this than hardcoding?
			const fetchHeaders = new Headers({
				"User-Agent":
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
			});
			// Set Referer if possible
			try {
				const { origin } = new URL(targetUrl);
				// Ensure origin is http/https to avoid errors with data URLs or other schemes
				if (origin.startsWith("http")) {
					fetchHeaders.set("Referer", origin + "/");
				}
			} catch (e) {
				// Log if URL parsing fails for Referer, but proceed without it.
				console.warn(
					`Could not set Referer for URL (${targetUrl}): ${e instanceof Error ? e.message : String(e)}`,
				);
			}

			try {
				console.log(`Fetching: ${targetUrl}`);
				const response = await fetch(targetUrl, { headers: fetchHeaders });

				// Handle failed fetches directly
				if (!response.ok) {
					console.error(
						`Failed fetch for ${targetUrl}: Status ${response.status}`,
					);
					return new Response(
						`Proxy failed to fetch resource: ${response.status}`,
						{
							// Slightly clearer error message
							status: response.status,
							headers: { ...corsHeaders, "Content-Type": "text/plain" },
						},
					);
				}

				// Process successful response
				const responseHeaders = new Headers(response.headers);
				Object.entries(corsHeaders).forEach(([key, value]) =>
					responseHeaders.set(key, value),
				);
				responseHeaders.set("Cache-Control", "public, max-age=604800"); // 1 week cache
				// Ensure Content-Type only if missing (original logic is fine, default to octet-stream)
				if (!responseHeaders.has("Content-Type")) {
					responseHeaders.set("Content-Type", "application/octet-stream");
				}

				return new Response(response.body, {
					status: response.status,
					statusText: response.statusText,
					headers: responseHeaders,
				});
			} catch (error) {
				console.error(`Network error fetching ${targetUrl}:`, error);
				// Use the existing error helper for consistency
				return jsonResponse(
					createErrorResponse("Proxy fetch network error", error),
				);
			}
		},
		false, // No authentication needed
	);

	router.add(
		"GET",
		"/api/favicon",
		async (
			request: Request,
			_env: Env,
			_user: ServerUser,
			_params?: Record<string, string>,
		) => {
			const url = new URL(request.url);
			const domain = url.searchParams.get("domain");
			if (!domain)
				return jsonResponse(createErrorResponse("Missing domain", null, 400));
			const decDomain = decodeURIComponent(domain);

			const cachedUrl = await globalLinks.getFavicon(decDomain);
			if (cachedUrl) {
				const m = cachedUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
				if (m) {
					const s = atob(m[2]);
					const b = new Uint8Array(s.length);
					for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
					return createResponse(b.buffer, 200, m[1], {
						"Cache-Control": "public,max-age=2592000",
					}); // 30 days
				}
			}

			let res = await fetch(
				`https://icons.duckduckgo.com/ip3/${decDomain}.ico`,
			).catch(() => null);
			if (!res || !res.ok)
				res = await fetch(
					`https://www.google.com/s2/favicons?sz=32&domain_url=${decDomain}`,
				).catch(() => null);

			if (!res || !res.ok) {
				// Both failed, return transparent PNG
				const s = atob(
					"R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
				);
				const b = new Uint8Array(s.length);
				for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
				// Do not store "not found" in KV, only HTTP cache it.
				return createResponse(b.buffer, 200, "image/png", {
					"Cache-Control": "public,max-age=86400",
				}); // Cache "not found" for 1 day
			}

			// Store the favicon in KV as base64
			const buffer = await res.arrayBuffer();
			const ct = res.headers.get("Content-Type") || "image/x-icon";
			const u8 = new Uint8Array(buffer);
			let bin = "";
			for (let i = 0; i < u8.length; i++) {
				bin += String.fromCharCode(u8[i]);
			}
			const dataUrl = `data:${ct};base64,${btoa(bin)}`;
			await globalLinks.setFavicon(decDomain, dataUrl); // Await the KV put operation
			return createResponse(buffer, 200, ct, {
				"Cache-Control": "public,max-age=2592000",
			}); // 30 days
		},
		false,
	);

	router.add(
		"GET",
		"/api/calendar/:token.ics",
		async (request, env, _user, _params) => {
			const url = new URL(request.url);
			const match = url.pathname.match(/^\/api\/calendar\/(.+)\.ics$/);
			const token = match ? match[1] : null;

			if (!token) {
				return createResponse(
					"Invalid calendar URL format.",
					400,
					"text/plain",
				);
			}

			try {
				const tokenKey = `token:${token}`;
				const username = await env.HAPPENINGS.get(tokenKey);

				if (!username) {
					return createResponse(
						"Invalid or expired calendar token.",
						404,
						"text/plain",
					);
				}

				const calendarUser: ServerUser = {
					id: username,
					username: username,
					isAuthenticated: true,
				};
				const userLinks = new KVLinkService(env.HAPPENINGS, calendarUser);
				const entries = await userLinks.getLinks();

				const icsContent = generateICS(entries);
				// Explicitly set charset for text/calendar
				return createResponse(icsContent, 200, "text/calendar; charset=utf-8", {
					"Cache-Control": "no-cache, no-store, must-revalidate",
					Pragma: "no-cache",
					Expires: "0",
				});
			} catch (error) {
				console.error(`Token: ${token}`, error);
				// Ensure any error during ICS generation returns a plain text response
				const errorMessage =
					error instanceof Error
						? error.message
						: "Unknown error during ICS generation";
				console.error(
					`Token: ${token}, Error: ${errorMessage}, Stack: ${error instanceof Error ? error.stack : "N/A"}`,
				);
				return createResponse(
					`Failed to generate calendar file: ${errorMessage}`,
					500,
					"text/plain; charset=utf-8",
				);
			}
		},
		false,
	);

	router.add(
		"POST",
		"/api/register",
		async (request) => {
			try {
				const { username, password } =
					(await request.json()) as UserCredentials;

				if (!username || !password) {
					return jsonResponse(
						createErrorResponse(
							"Username and password are required",
							null,
							400,
						),
					);
				}
				if (!isValidUsername(username)) {
					return jsonResponse(
						createErrorResponse("Invalid username format.", null, 400),
					);
				}
				if (!isValidEmojiPassword(password)) {
					return jsonResponse(
						createErrorResponse("Invalid password format.", null, 400),
					);
				}

				const userKey = `user:${username}`;
				const existingUser = await env.HAPPENINGS.get(userKey);
				if (existingUser) {
					return jsonResponse(
						createErrorResponse("Username already taken", null, 409),
					);
				}

				const calendarToken = uuidv4();
				const tokenKey = `token:${calendarToken}`;

				// A user has one calendar token at a time
				// TODO: There might be a reason why we shouldn't use the username as plain text
				// and instead maybe use a UUID as the id
				const newUser: ServerUser & {
					password: string;
					calendarToken: string;
				} = {
					id: username,
					username,
					password,
					isAuthenticated: true,
					calendarToken: calendarToken,
				};

				await env.HAPPENINGS.put(userKey, JSON.stringify(newUser));
				await env.HAPPENINGS.put(tokenKey, username);

				const sessionUser: ServerUser = {
					id: newUser.id,
					username: newUser.username,
					isAuthenticated: true,
				};
				const sessionValue = createSessionValue(sessionUser);

				const response = jsonResponse(
					createSuccessResponse({ username: newUser.username }),
				);
				response.headers.set(
					"Set-Cookie",
					`happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`,
				);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse("Registration failed", error));
			}
		},
		false,
	);

	// Login
	router.add(
		"POST",
		"/api/login",
		async (request) => {
			try {
				const { username, password } =
					(await request.json()) as UserCredentials;
				if (!username || !password) {
					return jsonResponse(
						createErrorResponse(
							"Username and password are required",
							null,
							400,
						),
					);
				}

				const userJson = await env.HAPPENINGS.get(`user:${username}`);
				if (!userJson) {
					return jsonResponse(
						createErrorResponse("Invalid credentials", null, 401),
					);
				}

				const storedUser = JSON.parse(userJson) as ServerUser & {
					password: string;
				};
				if (storedUser.password !== password) {
					return jsonResponse(
						createErrorResponse("Invalid credentials", null, 401),
					);
				}

				const sessionUser: ServerUser = {
					id: storedUser.id,
					username: storedUser.username,
					isAuthenticated: true,
				};
				const sessionValue = createSessionValue(sessionUser);

				const response = jsonResponse(createSuccessResponse(sessionUser));
				response.headers.set(
					"Set-Cookie",
					`happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
				);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse("Login failed", error));
			}
		},
		false,
	);

	router.add(
		"POST",
		"/api/logout",
		async () => {
			const response = jsonResponse(createSuccessResponse({ success: true }));
			addSessionClearCookie(response);
			return response;
		},
		false,
	);

	router.add(
		"GET",
		"/api/me",
		async (
			_request: Request,
			_env: Env,
			user: ServerUser /* THIS is the user from the cookie */,
		) => {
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
		"GET",
		"/api/me/calendar-url",
		async (request, env, authenticatedUser) => {
			try {
				const userJson = await env.HAPPENINGS.get(
					`user:${authenticatedUser.username}`,
				);
				if (!userJson) {
					return jsonResponse(createErrorResponse("User not found", null, 404));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & {
					calendarToken?: string;
				};
				if (!storedUser.calendarToken) {
					return jsonResponse(
						createErrorResponse("Calendar token not found", null, 404),
					);
				}

				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const calendarUrl = `${baseUrl}/api/calendar/${storedUser.calendarToken}.ics`;

				return jsonResponse(createSuccessResponse({ calendarUrl }));
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to retrieve calendar URL", error),
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/me/regenerate-calendar-token",
		async (request, env, authenticatedUser) => {
			try {
				const userKey = `user:${authenticatedUser.username}`;
				const userJson = await env.HAPPENINGS.get(userKey);
				if (!userJson) {
					return jsonResponse(createErrorResponse("User not found", null, 404));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & {
					password?: string;
					calendarToken?: string;
				};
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

				return jsonResponse(
					createSuccessResponse({ calendarUrl: newCalendarUrl }),
				);
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to regenerate calendar token", error),
				);
			}
		},
		true,
	);

	router.add(
		"DELETE",
		"/api/account",
		async (request, env, authenticatedUser) => {
			try {
				const userKey = `user:${authenticatedUser.username}`;
				const userJson = await env.HAPPENINGS.get(userKey);
				await env.HAPPENINGS.delete(userKey);
				const linkService = new KVLinkService(
					env.HAPPENINGS,
					authenticatedUser,
				);
				await linkService.clearAll();
				if (userJson) {
					try {
						const storedUser = JSON.parse(userJson) as ServerUser & {
							calendarToken?: string;
						};
						if (storedUser.calendarToken) {
							await env.HAPPENINGS.delete(`token:${storedUser.calendarToken}`);
						}
					} catch (parseError) {
						console.error(
							"Error parsing user data during account deletion:",
							parseError,
						);
					}
				}
				const response = jsonResponse(createSuccessResponse({ success: true }));
				addSessionClearCookie(response);
				return response;
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to delete account", error),
				);
			}
		},
		true,
	);

	// Debug endpoints - only in development/testing
	router.add(
		"GET",
		"/api/debug/files",
		async (request, env, _user) => {
			try {
				const eventParserService = new EventParserService(
					env.GROQ_API_KEY,
					env.HAPPENINGS,
				);
				const files = await eventParserService.listDebugFiles();
				return jsonResponse(createSuccessResponse({ files }));
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to list debug files", error),
				);
			}
		},
		false, // No auth required for debug endpoints
	);

	router.add(
		"GET",
		"/api/debug/content/:filename",
		async (request, env, _user, params) => {
			try {
				const filename = params?.filename;
				if (!filename) {
					return jsonResponse(
						createErrorResponse("Missing filename parameter", null, 400),
					);
				}

				const eventParserService = new EventParserService(
					env.GROQ_API_KEY,
					env.HAPPENINGS,
				);
				const content = await eventParserService.getDebugContent(filename);

				if (!content) {
					return jsonResponse(
						createErrorResponse("Debug file not found", null, 404),
					);
				}

				return createResponse(content, 200, "text/html");
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to retrieve debug content", error),
				);
			}
		},
		false, // No auth required for debug endpoints
	);

	return router;
}

/**
 * Adds a Set-Cookie header to the given Response to clear the session cookie.
 * @param response The Response object to modify.
 */
const addSessionClearCookie = (response: Response): void => {
	response.headers.set(
		"Set-Cookie",
		"happenings_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0",
	);
};
