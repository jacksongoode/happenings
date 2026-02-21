import { atom, onSet } from "nanostores";
import type { LinkEntry, User } from "../../common/types";
import { sortEntries } from "./utils";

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

/**
 * Tracks which event card is currently expanded (by entry ID).
 * null means no card is expanded. Only one card can be expanded at a time.
 */
export const $expandedEventId = atom<string | null>(null);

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
 * Merges new entries from the server with existing local entries.
 * This function handles additions, updates, and deletions.
 * @param serverEntries The fresh array of LinkEntry objects from the server.
 */
export const mergeInitialEntries = (serverEntries: LinkEntry[]) => {
	const currentEntries = $localEntries.get();
	const tempEntries = currentEntries.filter((entry) =>
		entry.id.startsWith("temp-"),
	);
	setLocalEntries([...serverEntries, ...tempEntries]);
};

/**
 * Sets the authentication state and updates the user object.
 * @param user The user object. If null, it signifies logout.
 */
export const setAuthenticatedUser = (user: User | null) => {
	const isAuthed = !!(user?.isAuthenticated && user.username);
	const authState = isAuthed ? "authenticated" : "unauthenticated";

	document.documentElement.classList.remove("authenticated", "unauthenticated");
	document.documentElement.classList.add(authState);

	$currentUser.set(
		isAuthed
			? (user as User)
			: { username: "anonymous", isAuthenticated: false },
	);
};

/**
 * Listens for changes to the currentUser store and saves them to localStorage.
 */
onSet($currentUser, ({ newValue }) => {
	try {
		if (newValue?.isAuthenticated) {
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
	if (user?.isAuthenticated) {
		try {
			const persistentEntries = newValue.filter(
				(entry) => !entry.id.startsWith("temp-"),
			);
			localStorage.setItem(
				USER_ENTRIES_STORAGE_KEY,
				JSON.stringify(persistentEntries),
			);
		} catch (e) {
			console.error("Error saving user entries to storage:", e);
		}
	}
});

function getUserFromStorage(): User {
	if (typeof localStorage === "undefined") {
		return { username: "anonymous", isAuthenticated: false };
	}
	try {
		const userData = localStorage.getItem(USER_STORAGE_KEY);
		if (userData) {
			const parsed = JSON.parse(userData);
			if (parsed?.isAuthenticated && parsed.username) {
				return parsed as User;
			}
		}
	} catch (e) {
		console.error("Error retrieving user from storage:", e);
	}
	return { username: "anonymous", isAuthenticated: false };
}

function getUserEntriesFromStorage(): LinkEntry[] {
	if (typeof localStorage === "undefined") {
		return [];
	}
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
	} catch {
		console.error(
			"Error parsing user entries from storage. Clearing potentially corrupted data.",
		);
	}
	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	return [];
}
