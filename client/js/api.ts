/**
 * This module encapsulates all API functions for interacting with the backend
 */

import type { EntryDetails, LinkEntry, User } from "../../common/types"; // Import shared types
import { API_CONFIG } from "./constants";

type UserCacheData = User & { id: string };

export type Subscription = {
	id: string;
	url: string;
	label: string | null;
	event_count: number;
	last_run_at: string | null;
	last_error: string | null;
};

/**
 * Gets user context for localization (timezone and language)
 * Essential for the AI to parse relative dates correctly.
 */
const getUserContext = () => ({
	timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
	language: navigator.language.split("-")[0],
});

let userCache: UserCacheData | null = null;

async function handleApiResponse(response: Response): Promise<any> {
	// 204 No Content means the request succeeded but there is no body to return.
	if (response.status === 204) {
		return null;
	}

	if (!response.ok) {
		if (response.status === 401) {
			window.dispatchEvent(new CustomEvent("happenings:unauthorized"));
			throw new Error("Session expired. Please log in again.");
		}

		let errorMessage: string;
		try {
			const errorData = await response.json();
			errorMessage =
				errorData.message ||
				errorData.error?.message ||
				`HTTP error ${response.status}`;
		} catch {
			errorMessage = `HTTP error ${response.status}`;
		}
		throw Object.assign(new Error(errorMessage), { status: response.status });
	}

	const contentType = response.headers.get("content-type");
	if (!contentType || !contentType.includes("application/json")) {
		return null;
	}

	try {
		const body = await response.json();
		// Many of our API responses wrap the actual data in a 'data' property.
		return body && Object.hasOwn(body, "data") ? body.data : body;
	} catch (e) {
		console.error("Failed to parse JSON response", e);
		throw new Error("Invalid JSON response from server", { cause: e });
	}
}

/** A request with an optional JSON body. */
const send = (endpoint: string, method: string, body?: object) =>
	API.request(endpoint, {
		method,
		...(body && { body: JSON.stringify(body) }),
	});

/**
 * API client for interacting with the backend
 */
const API = {
	/**
	 * Makes a single request to the API
	 */
	async request(endpoint: string, options: RequestInit = {}) {
		// A binary body (Blob or ArrayBuffer) is sent with its own content type.
		const isRawBody =
			options.body instanceof Blob || options.body instanceof ArrayBuffer;
		const res = await fetch(`${API_CONFIG.BASE_URL}/${endpoint}`, {
			credentials: "include",
			...options,
			headers: {
				...(!isRawBody && { "Content-Type": "application/json" }),
				...(options.headers as Record<string, string>),
			},
		}).catch((error) => {
			error.message = `API request to ${endpoint} failed: ${error.message}`;
			throw error;
		});
		return handleApiResponse(res);
	},

	get: async (): Promise<LinkEntry[]> =>
		(await API.request("happenings")) || [],

	/**
	 * Deletes one or more happenings by their IDs.
	 */
	delete: async (ids: string[]): Promise<null> =>
		ids.length ? send("happenings", "DELETE", { ids }) : null,

	addLink: (source: { url: string } | { text: string }): Promise<LinkEntry> =>
		send("happenings/analyze", "POST", { ...source, ...getUserContext() }),

	getSubscriptions: async (): Promise<Subscription[]> =>
		(await API.request("subscriptions")) || [],

	/** Follows an Instagram profile or calendar feed; it is read in the background. */
	subscribe: (url: string): Promise<{ id: string }> =>
		send("subscribe", "POST", { url, ...getUserContext() }),

	/** Re-adds upcoming subscribed events that were deleted. */
	restoreSubscriptionEvents: (): Promise<LinkEntry[]> =>
		send("subscriptions/restore", "POST"),

	/** Checks a subscription for new events now. */
	refreshSubscription: (id: string): Promise<null> =>
		send(`subscriptions/${id}/refresh`, "POST"),

	unsubscribe: (id: string): Promise<null> =>
		send(`subscriptions/${id}`, "DELETE"),

	/**
	 * Uploads a compressed photo blob to the server for storage in R2.
	 */
	uploadPhoto: async (
		blob: Blob,
		filename: string,
	): Promise<{ key: string }> => {
		const result = await API.request("happenings/upload-image", {
			method: "POST",
			headers: {
				"Content-Type": blob.type || "image/jpeg", // Send the blob's MIME type
				"X-Filename": encodeURIComponent(filename), // Send filename via header
			},
			body: blob,
		});

		if (!result?.key) {
			throw new Error(
				"Image upload succeeded but server did not return a valid key.",
			);
		}
		return result;
	},

	/** Triggers analysis of a photo already uploaded to R2. */
	analyzePhotoByKey: (
		key: string,
		filename: string,
		palette?: string[],
	): Promise<LinkEntry> =>
		send("happenings/analyze-photo", "POST", {
			key,
			filename,
			palette,
			...getUserContext(),
		}),

	/**
	 * Clears all happenings for the user.
	 */
	clearAll: (): Promise<null> => send("happenings/clear", "POST"),

	/**
	 * Updates a happening's details by ID.
	 */
	update: (id: string, updates: Partial<EntryDetails>): Promise<LinkEntry> =>
		send(`happenings/${id}`, "PATCH", { updates }),

	/**
	 * Gets current user info, cached in-memory to avoid redundant requests.
	 */
	getUser: async (forceRefresh = false): Promise<UserCacheData | null> => {
		if (userCache && !forceRefresh) return userCache;
		const user: UserCacheData | null = await API.request("me").catch(
			() => null,
		);
		userCache =
			user?.username && user?.id
				? { id: user.id, username: user.username, isAuthenticated: true }
				: null;
		return userCache;
	},

	login: (username: string, password: string): Promise<UserCacheData> =>
		send("login", "POST", { username, password }),

	logout: (): Promise<any> => send("logout", "POST"),

	register: (username: string, password: string): Promise<UserCacheData> =>
		send("register", "POST", { username, password }),

	/**
	 * Deletes the current user account.
	 */
	deleteAccount: (): Promise<any> => send("account", "DELETE"),

	/**
	 * Explicitly clear the user cache.
	 */
	clearUserCache: () => {
		userCache = null;
	},

	/**
	 * Gets the unique calendar subscription URL for the current user.
	 */
	getCalendarUrl: async (): Promise<string> =>
		(await API.request("me/calendar-url")).calendarUrl,

	/**
	 * Regenerates the calendar subscription token and returns the new URL.
	 */
	regenerateCalendarToken: async (): Promise<string> =>
		(await send("me/regenerate-calendar-token", "POST")).calendarUrl,
};

export { API };
