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
 * Set of IDs that were recently added via API and might not be in KV list yet.
 * Used to prevent "flicker" or temporary disappearance due to eventual consistency.
 * We store them with a timestamp to expire them after a few seconds.
 */
const recentlyAdded = new Map<string, number>();
const RECENT_ADD_EXPIRY_MS = 10000; // 10 seconds is plenty for KV replication

/**
 * Tracks an ID as recently added to protect it from stale server syncs.
 */
export const trackRecentlyAdded = (id: string) => {
	if (id.startsWith("temp-")) return;
	recentlyAdded.set(id, Date.now());
};

/**
 * Merges new entries from the server with existing local entries.
 * This function handles additions, updates, and deletions while respecting
 * temporary entries and recently added entries (KV consistency protection).
 * @param serverEntries The fresh array of LinkEntry objects from the server.
 */
export const mergeInitialEntries = (serverEntries: LinkEntry[]) => {
	const localEntries = $localEntries.get();
	const now = Date.now();

	// Clean up expired entries from the recentlyAdded map
	for (const [id, timestamp] of recentlyAdded.entries()) {
		if (now - timestamp > RECENT_ADD_EXPIRY_MS) {
			recentlyAdded.delete(id);
		}
	}

	const serverIds = new Set(serverEntries.map((e) => e.id));
	const finalEntries = new Map(serverEntries.map((e) => [e.id, e]));

	for (const localEntry of localEntries) {
		const isTemp = localEntry.id.startsWith("temp-");
		const isRecentlyAdded = recentlyAdded.has(localEntry.id);

		// If it's a temp entry or was recently added, keep it even if not on server yet
		if ((isTemp || isRecentlyAdded) && !serverIds.has(localEntry.id)) {
			finalEntries.set(localEntry.id, localEntry);
		}

		// If it WAS recently added but is now ON the server, we can stop tracking it
		if (isRecentlyAdded && serverIds.has(localEntry.id)) {
			recentlyAdded.delete(localEntry.id);
		}
	}

	setLocalEntries(Array.from(finalEntries.values()));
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
			localStorage.setItem(USER_ENTRIES_STORAGE_KEY, JSON.stringify(newValue));
		} catch (e) {
			console.error("Error saving user entries to storage:", e);
		}
	}
});

function getUserFromStorage(): User {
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
	} catch (_e) {
		console.error(
			"Error parsing user entries from storage. Clearing potentially corrupted data.",
		);
	}
	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	return [];
}
