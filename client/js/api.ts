/**
 * This module encapsulates all API functions for interacting with the backend
 */

import type { EntryDetails, LinkEntry, User } from "../../common/types"; // Import shared types
import { sleep, withRetries } from "./utils";

type UserCacheData = User & { id: string };

const defaultOptions = {
	headers: {
		"Content-Type": "application/json",
	},
	credentials: "include" as RequestCredentials,
};

let userCache: UserCacheData | null = null;

/**
 * Handles API response and converts to JSON or null for 204
 * @param {Response} response - The fetch Response object
 * @returns {Promise<any>} Parsed JSON response or null for 204
 * @throws Will throw if response is not ok
 */
async function handleApiResponse(response: Response): Promise<any> {
	if (response.status === 204) {
		return null;
	}

	if (!response.ok) {
		let errorMessage: string;
		try {
			const errorData = await response.json();
			errorMessage = errorData.message || `HTTP error ${response.status}`;
		} catch (_e) {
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
		if (body && Object.hasOwn(body, "data")) {
			return body.data;
		}
		return body;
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
	async request(endpoint: string, options = {}) {
		const mergedOptions = { ...defaultOptions, ...options };
		const makeRequest = async () => {
			try {
				const res = await fetch(`/api/${endpoint}`, mergedOptions);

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
				if (error.message) {
					error.message = `API request to ${endpoint} failed: ${error.message}`;
				}
				throw error;
			}
		};

		// Skip retries for auth-related endpoints
		const authEndpoints = [
			"me",
			"login",
			"logout",
			"register",
			"account",
			"me/calendar-url",
			"me/regenerate-calendar-token",
		];
		// Check if endpoint *starts* with any of these (to handle /account delete)
		if (authEndpoints.some((authEp) => endpoint.startsWith(authEp))) {
			return makeRequest();
		}

		return withRetries(makeRequest);
	},

	/**
	 * Fetches all happenings for the user.
	 * @returns {Promise<LinkEntry[]>} Array of happenings.
	 */
	get: async (): Promise<LinkEntry[]> => {
		try {
			const data = await API.request("happenings");
			return data || [];
		} catch (error) {
			console.error("Error fetching events:", error);
			return []; // Return empty array on failure
		}
	},

	/**
	 * Deletes one or more happenings by their IDs.
	 * Returns null on successful deletion (204 No Content).
	 * @param {string[]} ids - The array of happening IDs to delete.
	 * @returns {Promise<null>} Null on success.
	 */
	delete: async (ids: string[]): Promise<null> => {
		try {
			if (ids.length === 0) {
				console.warn("API.delete called with empty ID array.");
				return null;
			}

			return await API.request(`happenings`, {
				method: "DELETE",
				body: JSON.stringify({ ids }),
			});
		} catch (error: any) {
			console.error(
				`Error deleting event(s) with ID(s) ${ids.join(", ")}:`,
				error,
			);
			throw error; // Re-throw to allow UI handling
		}
	},

	/**
	 * Analyzes a URL and adds the event to the database if successful.
	 * @param {string} url - The URL to add and analyze.
	 * @returns {Promise<LinkEntry>} The resulting happening entry.
	 */
	addLink: (url: string): Promise<LinkEntry> => {
		const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		const language = navigator.language.split("-")[0];
		return API.request("happenings/analyze", {
			method: "POST",
			body: JSON.stringify({ url, timezone, language }),
		});
	},

	/**
	 * Uploads a compressed photo blob to the server for temporary storage in R2.
	 * @param {Blob} blob - The compressed image blob (likely JPEG).
	 * @param {string} filename - The original filename.
	 * @returns {Promise<{ key: string }>} Promise resolving to an object containing the R2 object key.
	 */
	uploadPhoto: async (
		blob: Blob,
		filename: string,
	): Promise<{ key: string }> => {
		// We need to send raw binary data, not JSON
		const headers = {
			"Content-Type": blob.type || "image/jpeg", // Send the blob's MIME type
			"X-Filename": encodeURIComponent(filename), // Send filename via header
		};
		// Use fetch directly here as API.request assumes JSON request/response
		const response = await fetch("/api/happenings/upload-image", {
			method: "POST",
			headers: headers,
			body: blob,
			credentials: "include" as RequestCredentials,
		});
		// Handle response manually as it's not the standard API structure
		if (!response.ok) {
			let errorMessage = `Image upload failed: ${response.status}`;
			try {
				const errorData = await response.json();
				errorMessage = errorData?.error?.message || errorMessage;
			} catch (_e) {
				// Ignore JSON parsing error if response is not JSON
			}
			throw new Error(errorMessage);
		}
		// Expecting { success: true, data: { key: '...' } }
		const result = await response.json();
		if (!result.success || !result.data?.key) {
			throw new Error(
				"Image upload succeeded but server did not return a valid key.",
			);
		}
		return result.data; // Should be { key: '...' }
	},

	/**
	 * Triggers analysis of a photo already uploaded to R2.
	 * @param {string} key - The R2 object key for the uploaded photo.
	 * @param {string} filename - The original filename (for context).
	 * @returns {Promise<LinkEntry>} The resulting happening entry.
	 */
	analyzePhotoByKey: (key: string, filename: string): Promise<LinkEntry> => {
		const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		const language = navigator.language.split("-")[0];
		return API.request("happenings/analyze-photo", {
			method: "POST",
			body: JSON.stringify({ key, filename, timezone, language }),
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
	 * @returns {Promise<UserCacheData | { username: string, isAuthenticated: false }>} User info.
	 */
	getUser: async (): Promise<
		UserCacheData | { username: string; isAuthenticated: false }
	> => {
		// 1. Check in-memory cache
		if (userCache) {
			return userCache;
		}

		// 2. If not in memory, ALWAYS try calling /api/me.
		try {
			const userData = (await API.request("me")) as UserCacheData | null;

			if (userData?.username && userData?.id) {
				userCache = {
					id: userData.id,
					username: userData.username,
					isAuthenticated: true,
				};
				return userCache as UserCacheData;
			} else {
				userCache = null;
			}
		} catch (_error: any) {
			userCache = null;
		}

		// 3. If all else fails, return anonymous user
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
