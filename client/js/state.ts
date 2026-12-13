import { atom, onSet } from "nanostores";
import type { LinkEntry, User } from "../../common/types";
import { safeJsonParse } from "../../common/utils/url";
import { sortEntries } from "./utils";

export const USER_ENTRIES_STORAGE_KEY = "happenings_user_entries";

const USER_STORAGE_KEY = "happenings_user";
const HIDDEN_STORAGE_KEY = "happenings_hidden_sources";

/** Subscription labels (`via`) whose events are hidden from the list, per device. */
export const $hiddenSources = atom<string[]>(
	(typeof localStorage !== "undefined" &&
		safeJsonParse<string[]>(localStorage.getItem(HIDDEN_STORAGE_KEY))) ||
		[],
);
onSet($hiddenSources, ({ newValue }) =>
	localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(newValue)),
);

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

/** The calendar day the list is narrowed to, with that day's entry ids in order. */
export const $dayFilter = atom<{ day: string; ids: string[] } | null>(null);

/**
 * Updates the entire list of local entries.
 * Ensures entries are unique and sorted.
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
 * Handles additions, updates, and deletions.
 */
export const mergeInitialEntries = (serverEntries: LinkEntry[]) => {
	const currentEntries = $localEntries.get();
	const tempEntries = currentEntries.filter((entry) =>
		entry.id.startsWith("temp-"),
	);
	setLocalEntries([...serverEntries, ...tempEntries]);
};

/** Replaces the entry with the matching id (optimistic updates/rollbacks). */
export const replaceEntry = (id: string, replacement: LinkEntry) =>
	setLocalEntries(
		$localEntries.get().map((entry) => (entry.id === id ? replacement : entry)),
	);

/**
 * Sets the authentication state and updates the user object.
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
	const userData = localStorage.getItem(USER_STORAGE_KEY);
	const parsed = safeJsonParse<User>(userData);
	if (parsed?.isAuthenticated && parsed.username) {
		return parsed;
	}
	return { username: "anonymous", isAuthenticated: false };
}

function getUserEntriesFromStorage(): LinkEntry[] {
	if (typeof localStorage === "undefined") {
		return [];
	}
	const entriesData = localStorage.getItem(USER_ENTRIES_STORAGE_KEY);
	const parsed = safeJsonParse<LinkEntry[]>(entriesData);
	if (Array.isArray(parsed)) {
		return parsed;
	}
	if (entriesData) {
		console.warn(
			"User entries from storage was not an array. Clearing malformed data.",
		);
		localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	}
	return [];
}
