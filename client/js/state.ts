import { atom, onSet } from "nanostores";
import type { LinkEntry, User } from "../../common/types";
import { sortEntries } from "./utils";

// --- Store Definitions ---

export const USER_STORAGE_KEY = "happenings_user";
export const USER_ENTRIES_STORAGE_KEY = "happenings_user_entries";

/**
 * Holds the current user's state.
 * Initial state is loaded from localStorage.
 */
export const $currentUser = atom<User>(getUserFromStorage());

/**
 * Holds the list of all link entries.
 * Initial state is loaded from localStorage.
 */
export const $localEntries = atom<LinkEntry[]>(getUserEntriesFromStorage());

// --- State-Modifying Functions ---

/**
 * Updates the entire list of local entries.
 * Ensures entries are unique and sorted.
 * @param newEntries The new array of LinkEntry objects.
 */
export const setLocalEntries = (newEntries: LinkEntry[]) => {
	const uniqueEntriesMap = new Map<string, LinkEntry>();
	newEntries.forEach((entry) => {
		if (entry.id) {
			uniqueEntriesMap.set(entry.id, entry);
		}
	});
	const uniqueEntries = Array.from(uniqueEntriesMap.values());
	$localEntries.set(sortEntries(uniqueEntries));
};

/**
 * Sets the authentication state and updates the user object.
 * @param user The user object. If null, it signifies logout.
 */
export const setAuthenticatedUser = (user: User | null) => {
	const authState =
		user && user.isAuthenticated ? "authenticated" : "unauthenticated";
	document.documentElement.classList.remove("authenticated", "unauthenticated");
	document.documentElement.classList.add(authState);
	$currentUser.set(user ?? { username: "anonymous", isAuthenticated: false });
};

// --- Persistence (Side-Effects) ---

/**
 * Listens for changes to the currentUser store and saves them to localStorage.
 */
onSet($currentUser, ({ newValue }) => {
	try {
		if (newValue && newValue.isAuthenticated) {
			localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(newValue));
		} else {
			localStorage.removeItem(USER_STORAGE_KEY);
		}
	} catch (e) {
		console.error("Error saving user to storage:", e);
	}
});

/**
 * Listens for changes to the localEntries store and saves them to localStorage
 * ONLY if the user is authenticated.
 */
onSet($localEntries, ({ newValue }) => {
	const user = $currentUser.get();
	if (user && user.isAuthenticated) {
		try {
			localStorage.setItem(USER_ENTRIES_STORAGE_KEY, JSON.stringify(newValue));
		} catch (e) {
			console.error("Error saving user entries to storage:", e);
		}
	}
});

// --- Utility functions to get initial state ---

function getUserFromStorage(): User {
	try {
		const userData = localStorage.getItem(USER_STORAGE_KEY);
		if (userData) {
			const parsed = JSON.parse(userData);
			if (parsed && parsed.isAuthenticated && parsed.username) {
				return parsed as User;
			}
		}
	} catch (e) {
		console.error("Error retrieving user from storage:", e);
	}
	return { username: "anonymous", isAuthenticated: false };
}

function getUserEntriesFromStorage(): LinkEntry[] {
	const entriesData = localStorage.getItem(USER_ENTRIES_STORAGE_KEY);
	if (!entriesData) {
		return [];
	}
	try {
		const parsed = JSON.parse(entriesData);
		if (Array.isArray(parsed)) {
			return parsed as LinkEntry[];
		}
		console.warn(
			"User entries from storage was not an array. Clearing malformed data.",
		);
	} catch (e) {
		console.error(
			"Error parsing user entries from storage. Clearing potentially corrupted data.",
		);
	}
	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	return [];
}
