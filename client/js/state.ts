import type { LinkEntry, User } from '../../common/types';
import { UI } from './ui';
import { sortEntries } from './utils';

export const USER_STORAGE_KEY = 'happenings_user';
export const USER_ENTRIES_STORAGE_KEY = 'happenings_user_entries';

export let currentUser: User = { username: 'anonymous', isAuthenticated: false };
export let localEntries: LinkEntry[] = [];

export function getLocalEntries() {
	return localEntries;
}

export function setCurrentUser(user: User) {
	currentUser = user;
}

export const updateLocalStateAndUI = (newEntries: LinkEntry[]) => {
	const uniqueEntriesMap = new Map<string, LinkEntry>();
	newEntries.forEach((entry) => {
		if (entry.id) {
			uniqueEntriesMap.set(entry.id, entry);
		}
	});
	const uniqueEntries = Array.from(uniqueEntriesMap.values());

	localEntries = sortEntries(uniqueEntries);
	UI.updateList(localEntries);

	// Save entries to localStorage if user is authenticated
	if (currentUser && currentUser.isAuthenticated) {
		saveUserEntriesToStorage(localEntries);
	}
};

export const setAuthState = (state: 'authenticated' | 'unauthenticated') => {
	document.documentElement.classList.remove('authenticated', 'unauthenticated');
	document.documentElement.classList.add(state);
};

export const getUserFromStorage = (): User | null => {
	try {
		const userData = localStorage.getItem(USER_STORAGE_KEY);
		if (userData) {
			const parsed = JSON.parse(userData);
			if (parsed && parsed.isAuthenticated && parsed.username) {
				return parsed as User;
			}
		}
	} catch (e) {
		console.error('Error retrieving user from storage:', e);
	}
	return null;
};

export const saveUserToStorage = (user: User | null): void => {
	try {
		if (user && user.isAuthenticated) {
			localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
		} else {
			localStorage.removeItem(USER_STORAGE_KEY);
		}
	} catch (e) {
		console.error('Error saving user to storage:', e);
	}
};

export const getUserEntriesFromStorage = (): LinkEntry[] => {
	const entriesData = localStorage.getItem(USER_ENTRIES_STORAGE_KEY);
	if (!entriesData) {
		return [];
	}

	try {
		const parsed = JSON.parse(entriesData);
		if (Array.isArray(parsed)) {
			return parsed as LinkEntry[];
		}
		console.warn('User entries from storage was not an array. Clearing malformed data:', parsed);
	} catch (e) {
		console.error('Error parsing user entries from storage. Clearing potentially corrupted data:', e);
	}

	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	return [];
};

export const saveUserEntriesToStorage = (entries: LinkEntry[]): void => {
	try {
		localStorage.setItem(USER_ENTRIES_STORAGE_KEY, JSON.stringify(entries));
	} catch (e) {
		console.error('Error saving user entries to storage:', e);
	}
};
