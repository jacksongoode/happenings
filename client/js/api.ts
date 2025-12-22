/**
 * This module encapsulates all API functions for interacting with the backend
 */

import type { EntryDetails, LinkEntry, User } from "../../common/types"; // Import shared types
import { API_CONFIG } from "./constants";
import { sleep, withRetries } from "./utils";

type UserCacheData = User & { id: string };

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

/**
 * Handles API response, converting to JSON or returning null for No Content (204)
 * @param {Response} response - The fetch Response object
 * @returns {Promise<any>} Parsed JSON response, the .data property of the response, or null
 * @throws Will throw if response is not ok
 */
async function handleApiResponse(response: Response): Promise<any> {
	// 204 No Content means the request succeeded but there is no body to return.
	if (response.status === 204) {
		return null;
	}

	if (!response.ok) {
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
		throw new Error(errorMessage);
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
		throw new Error("Invalid JSON response from server");
	}
}

/**
 * API client for interacting with the backend
 */
const API = {
	/**
	 * Makes a request to the API with retries
	 * @param {string} endpoint - The API endpoint
	 * @param {Object} options - Fetch options
	 * @returns {Promise<any>} The response data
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

				if (res.status === 429) {
					const retryAfter = parseInt(
						res.headers.get("Retry-After") || "1",
						10,
					);
					await sleep(retryAfter * 1000);
					throw new Error("Rate limited");
				}

				return handleApiResponse(res);
			} catch (error: any) {
				// Don't wrap if it's already an API error message
				if (error.message && !error.message.startsWith("API request to")) {
					error.message = `API request to ${endpoint} failed: ${error.message}`;
				}
				throw error;
			}
		};

		// Skip retries for auth-related endpoints to avoid unexpected multiple attempts (e.g. login)
		if (
			API_CONFIG.AUTH_ENDPOINTS.some((authEp) => endpoint.startsWith(authEp))
		) {
			return makeRequest();
		}

		return withRetries(makeRequest);
	},

	/**
	 * Fetches all happenings for the user.
	 * @returns {Promise<LinkEntry[]>} Array of happenings.
	 */
	get: async (): Promise<LinkEntry[]> => {
		const data = await API.request("happenings");
		return data || [];
	},

	/**
	 * Deletes one or more happenings by their IDs.
	 * Returns null on successful deletion (204 No Content).
	 * @param {string[]} ids - The array of happening IDs to delete.
	 * @returns {Promise<null>} Null on success.
	 */
	delete: async (ids: string[]): Promise<null> => {
		if (ids.length === 0) return null;
		return API.request("happenings", {
			method: "DELETE",
			body: JSON.stringify({ ids }),
		});
	},

	/**
	 * Analyzes a URL and adds the event to the database if successful.
	 * @param {string} url - The URL to add and analyze.
	 * @returns {Promise<LinkEntry>} The resulting happening entry.
	 */
	addLink: (url: string): Promise<LinkEntry> => {
		return API.request("happenings/analyze", {
			method: "POST",
			body: JSON.stringify({ url, ...getUserContext() }),
		});
	},

	/**
	 * Uploads a compressed photo blob to the server for storage in R2.
	 * @param {Blob} blob - The compressed image blob (JPEG).
	 * @param {string} filename - The original filename.
	 * @returns {Promise<{ key: string }>} Promise resolving to an object containing the R2 object key.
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

	/**
	 * Triggers analysis of a photo already uploaded to R2.
	 * @param {string} key - The R2 object key for the uploaded photo.
	 * @param {string} filename - The original filename (for context).
	 * @returns {Promise<LinkEntry>} The resulting happening entry.
	 */
	analyzePhotoByKey: (key: string, filename: string): Promise<LinkEntry> => {
		return API.request("happenings/analyze-photo", {
			method: "POST",
			body: JSON.stringify({ key, filename, ...getUserContext() }),
		});
	},

	/**
	 * Clears all happenings for the user. Returns null on success (204 No Content).
	 * @returns {Promise<null>} Null on success.
	 */
	clearAll: async (): Promise<null> => {
		return API.request("happenings/clear", {
			method: "POST",
		});
	},

	/**
	 * Force clears the entire database (use with caution).
	 * @returns {Promise<any>} Backend confirmation message.
	 */
	forceClear: (): Promise<{ message: string }> => {
		return API.request("happenings/force-clear", {
			method: "POST",
		});
	},

	/**
	 * Updates a happening's details by ID. Endpoint expects ID in path.
	 * @param {string} id - The ID of the happening to update.
	 * @param {Partial<EntryDetails>} updates - The updates to apply.
	 * @returns {Promise<LinkEntry>} The updated happening entry.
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
	 * Gets current user info.
	 * Uses an in-memory cache to minimize redundant network requests.
	 * @returns {Promise<UserCacheData | { username: string, isAuthenticated: false }>} User info.
	 */
	getUser: async (): Promise<
		UserCacheData | { username: string; isAuthenticated: false }
	> => {
		if (userCache) {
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
		} catch (_error: any) {
			// Fail silently and return anonymous state
		}

		userCache = null;
		return { username: "anonymous", isAuthenticated: false };
	},

	/**
	 * Login with username and password.
	 * @param {string} username
	 * @param {string} password
	 * @returns {Promise<UserCacheData>} Login result including user data.
	 */
	login: (username: string, password: string): Promise<UserCacheData> => {
		return API.request("login", {
			method: "POST",
			body: JSON.stringify({ username, password }),
		});
	},

	/**
	 * Logout current user.
	 * @returns {Promise<any>} Logout result (structure depends on backend).
	 */
	logout: (): Promise<any> => {
		return API.request("logout", {
			method: "POST",
		});
	},

	/**
	 * Registers a new user.
	 * @param {string} username
	 * @param {string} password
	 * @returns {Promise<UserCacheData>} Registration result including user data.
	 */
	register: (username: string, password: string): Promise<UserCacheData> => {
		return API.request("register", {
			method: "POST",
			body: JSON.stringify({ username, password }),
		});
	},

	/**
	 * Deletes the current user account.
	 * @returns {Promise<any>} Result of account deletion.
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
	 * Sets the internal user cache.
	 * Used to seed the cache from local state to avoid redundant network requests.
	 */
	setUser: (user: UserCacheData | null) => {
		userCache = user;
	},

	/**
	 * Gets the unique calendar subscription URL for the current user.
	 * @returns {Promise<string>} The calendar URL.
	 */
	getCalendarUrl: async (): Promise<string> => {
		const responseData = (await API.request("me/calendar-url")) as {
			calendarUrl: string;
		};
		return responseData.calendarUrl;
	},

	/**
	 * Regenerates the calendar subscription token and returns the new URL.
	 * @returns {Promise<string>} The new calendar URL.
	 */
	regenerateCalendarToken: async (): Promise<string> => {
		const responseData = (await API.request("me/regenerate-calendar-token", {
			method: "POST",
		})) as { calendarUrl: string };
		return responseData.calendarUrl;
	},
};

export { API };
