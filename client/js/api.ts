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

const DEFAULT_OPTIONS: RequestInit = {
	headers: {
		"Content-Type": "application/json",
	},
	credentials: "include",
};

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

/**
 * API client for interacting with the backend
 */
const API = {
	/**
	 * Makes a single request to the API
	 */
	async request(endpoint: string, options: RequestInit = {}) {
		// If the body is binary (Blob or ArrayBuffer), we skip the default JSON content-type
		// so the browser can correctly set the boundary or the specific MIME type.
		const isRawBody =
			options.body instanceof Blob || options.body instanceof ArrayBuffer;

		const headers: Record<string, string> = {
			...(!isRawBody && (DEFAULT_OPTIONS.headers as Record<string, string>)),
			...(options.headers as Record<string, string>),
		};

		const mergedOptions = {
			...DEFAULT_OPTIONS,
			...options,
			headers,
		};

		const makeRequest = async () => {
			try {
				const res = await fetch(
					`${API_CONFIG.BASE_URL}/${endpoint}`,
					mergedOptions,
				);

				return handleApiResponse(res);
			} catch (error: any) {
				// Don't wrap if it's already an API error message
				if (error.message && !error.message.startsWith("API request to")) {
					error.message = `API request to ${endpoint} failed: ${error.message}`;
				}
				throw error;
			}
		};

		return makeRequest();
	},

	get: async (): Promise<LinkEntry[]> => {
		const data = await API.request("happenings");
		return data || [];
	},

	/**
	 * Deletes one or more happenings by their IDs.
	 */
	delete: async (ids: string[]): Promise<null> => {
		if (ids.length === 0) return null;
		return API.request("happenings", {
			method: "DELETE",
			body: JSON.stringify({ ids }),
		});
	},

	addLink: (source: { url: string } | { text: string }): Promise<LinkEntry> => {
		return API.request("happenings/analyze", {
			method: "POST",
			body: JSON.stringify({ ...source, ...getUserContext() }),
		});
	},

	getSubscriptions: async (): Promise<Subscription[]> =>
		(await API.request("subscriptions")) || [],

	/** Follows an Instagram profile or calendar feed; it is read in the background. */
	subscribe: (url: string): Promise<{ id: string }> =>
		API.request("subscribe", {
			method: "POST",
			body: JSON.stringify({ url, ...getUserContext() }),
		}),

	/** Re-adds upcoming subscribed events that were deleted. */
	restoreSubscriptionEvents: (): Promise<LinkEntry[]> =>
		API.request("subscriptions/restore", { method: "POST" }),

	unsubscribe: (id: string): Promise<null> =>
		API.request(`subscriptions/${id}`, { method: "DELETE" }),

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
	): Promise<LinkEntry> => {
		return API.request("happenings/analyze-photo", {
			method: "POST",
			body: JSON.stringify({ key, filename, palette, ...getUserContext() }),
		});
	},

	/**
	 * Clears all happenings for the user.
	 */
	clearAll: async (): Promise<null> => {
		return API.request("happenings/clear", {
			method: "POST",
		});
	},

	/**
	 * Updates a happening's details by ID.
	 */
	update: async (
		id: string,
		updates: Partial<EntryDetails>,
	): Promise<LinkEntry> => {
		try {
			return await API.request(`happenings/${id}`, {
				method: "PATCH",
				body: JSON.stringify({ updates }),
			});
		} catch (error: any) {
			console.error(`Error updating event with ID ${id}:`, error);
			throw error; // Re-throw for UI handling
		}
	},

	/**
	 * Gets current user info, cached in-memory to avoid redundant requests.
	 */
	getUser: async (forceRefresh = false): Promise<UserCacheData | null> => {
		if (userCache && !forceRefresh) {
			return userCache;
		}

		try {
			const userData = (await API.request("me")) as UserCacheData | null;

			if (userData?.username && userData?.id) {
				userCache = {
					id: userData.id,
					username: userData.username,
					isAuthenticated: true,
				};
				return userCache;
			}
		} catch {
			// Fail silently and return null state
		}

		userCache = null;
		return null;
	},

	login: (username: string, password: string): Promise<UserCacheData> => {
		return API.request("login", {
			method: "POST",
			body: JSON.stringify({ username, password }),
		});
	},

	logout: (): Promise<any> => {
		return API.request("logout", {
			method: "POST",
		});
	},

	register: (username: string, password: string): Promise<UserCacheData> => {
		return API.request("register", {
			method: "POST",
			body: JSON.stringify({ username, password }),
		});
	},

	/**
	 * Deletes the current user account.
	 */
	deleteAccount: (): Promise<any> => {
		return API.request("account", {
			method: "DELETE",
		});
	},

	/**
	 * Explicitly clear the user cache.
	 */
	clearUserCache: () => {
		userCache = null;
	},

	/**
	 * Gets the unique calendar subscription URL for the current user.
	 */
	getCalendarUrl: async (): Promise<string> => {
		const responseData = (await API.request("me/calendar-url")) as {
			calendarUrl: string;
		};
		return responseData.calendarUrl;
	},

	/**
	 * Regenerates the calendar subscription token and returns the new URL.
	 */
	regenerateCalendarToken: async (): Promise<string> => {
		const responseData = (await API.request("me/regenerate-calendar-token", {
			method: "POST",
		})) as { calendarUrl: string };
		return responseData.calendarUrl;
	},
};

export { API };
