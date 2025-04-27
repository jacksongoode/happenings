import { normalizeEventUrl, isValidUrl, compareUrls } from '../../common/utils/url-utils';
// Import the shared Entry/EntryDetails types
import type { LinkEntry, EntryDetails } from '../../common/types';
// Import the ServerUser type alias from the correct file
import type { ServerUser } from '../utils/auth-utils';
import { KVNamespace } from '@cloudflare/workers-types';
import { v4 as uuidv4 } from 'uuid'; // Import uuid

// Define LinkEntry based on the shared Entry type if needed locally,
// or preferably use Entry directly throughout the service.
// If keeping LinkEntry, ensure its structure matches Entry.
// export interface LinkEntry extends LinkEntry {} // Example alias

const LINKS_KEY_PREFIX = 'links:';
const USER_LINKS_KEY = (userId: string) => `${LINKS_KEY_PREFIX}${userId}`;
const ANONYMOUS_LINKS_KEY = `${LINKS_KEY_PREFIX}anonymous`;

/**
 * Service class for managing LinkEntry data stored in Cloudflare KV Namespace.
 * Handles operations based on the authenticated user context.
 */
export class KVLinkService {
	private kv: KVNamespace;
	private user: ServerUser;
	private linksKey: string;

	/**
	 * Creates an instance of KVLinkService.
	 * @param kv The KVNamespace instance.
	 * @param user The authenticated user (optional, defaults to anonymous).
	 */
	constructor(kv: KVNamespace, user?: ServerUser) {
		this.kv = kv;
		// Default to anonymous user if none provided, matching index.ts logic
		this.user = user || { id: 'anonymous', username: 'anonymous', isAuthenticated: false };
		this.linksKey = this.user.id === 'anonymous' ? ANONYMOUS_LINKS_KEY : USER_LINKS_KEY(this.user.id);
	}

	// Ensure methods consistently return the shared LinkEntry type
	private async getAllLinksForUser(): Promise<LinkEntry[]> {
		const linksJson = await this.kv.get(this.linksKey);
		return linksJson ? JSON.parse(linksJson) : [];
	}

	/**
	 * Retrieves all link entries for the current user.
	 * @returns A promise resolving to an array of LinkEntry objects.
	 */
	async getLinks(): Promise<LinkEntry[]> {
		return this.getAllLinksForUser();
	}

	/**
	 * Adds a new link entry with pre-fetched details for the current user.
	 * Checks for duplicates based on the normalized URL before adding.
	 * Generates mapLink if location is present in details.
	 * @param url The URL of the event.
	 * @param details The pre-fetched event details.
	 * @returns A promise resolving to the newly created LinkEntry.
	 * @throws Error if the URL is invalid (and not a photo pseudo-URL) or if a link with the same normalized URL already exists.
	 */
	async addLink(url: string, details: EntryDetails): Promise<LinkEntry> {
		// Skip URL validation for internal photo pseudo-URLs
		if (!url.startsWith('photo://') && !isValidUrl(url)) {
			throw new Error('Invalid URL provided');
		}
		// Normalize only if it's not a photo URL, otherwise use the pseudoUrl directly
		const normalized = url.startsWith('photo://') ? url : normalizeEventUrl(url);
		const currentLinks = await this.getAllLinksForUser();

		// Check for duplicate URL
		const existingEntry = currentLinks.find((link) => compareUrls(link.url, normalized));
		if (existingEntry) {
			throw new Error('Link already exists');
		}

		const mapLink = details.location?.trim()
			? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(details.location)}`
			: undefined;

		const completeDetails: EntryDetails = {
			...details,
			mapLink,
		};

		const newId = uuidv4(); // Generate unique ID
		const newEntry: LinkEntry = { id: newId, url: normalized, details: completeDetails };

		// Add the new entry to the list (prepend for chronological order in KV, though retrieval sorts)
		const updatedLinks = [newEntry, ...currentLinks];
		await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));

		return newEntry;
	}

	/**
	 * Updates the details of an existing link entry by its ID.
	 * Merges the provided partial details with the existing details.
	 * Regenerates the mapLink if the location is updated.
	 * @param id The ID of the link entry to update.
	 * @param details A partial object containing the details to update.
	 * @returns A promise resolving to the updated LinkEntry.
	 * @throws Error if the link entry with the given ID is not found.
	 */
	async updateLinkDetails(id: string, details: Partial<EntryDetails>): Promise<LinkEntry> {
		const currentLinks = await this.getAllLinksForUser();
		const linkIndex = currentLinks.findIndex((link) => link.id === id);

		if (linkIndex === -1) {
			throw new Error(`Link with ID ${id} not found for update`);
		}

		// Get the entry to update
		const entryToUpdate = currentLinks[linkIndex];

		// Regenerate mapLink if location is being updated
		let mapLink: string | undefined = entryToUpdate.details?.mapLink; // Preserve existing if not changed
		if (details.hasOwnProperty('location')) {
			// Check if location is explicitly in the updates
			mapLink = details.location?.trim()
				? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(details.location)}`
				: undefined;
		}

		// Merge existing details with new details, including the potentially updated mapLink
		const updatedDetails: EntryDetails = {
			...(entryToUpdate.details || {}), // Start with existing details
			...details, // Apply incoming updates
			mapLink, // Overwrite mapLink specifically
		};

		// Create the final updated entry object
		const updatedEntry: LinkEntry = {
			...entryToUpdate,
			details: updatedDetails,
		};

		// Replace the old entry with the updated one in the array
		currentLinks[linkIndex] = updatedEntry;

		// Save the entire updated list back to KV
		await this.kv.put(this.linksKey, JSON.stringify(currentLinks));

		return updatedEntry; // Return the fully updated entry
	}

	/**
	 * Deletes a link entry by its ID for the current user.
	 * Does nothing if the link entry is not found.
	 * @param id The ID of the link entry to delete.
	 * @returns A promise that resolves when the deletion is complete.
	 */
	async deleteLink(id: string): Promise<void> {
		const currentLinks = await this.getAllLinksForUser();
		const updatedLinks = currentLinks.filter((link) => link.id !== id);

		if (updatedLinks.length === currentLinks.length) {
			// Optionally throw error or just log if not found
			console.warn(`Link with ID ${id} not found for deletion.`);
			// throw new Error(`Link with ID ${id} not found for deletion`);
			return;
		}

		await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
	}

	/**
	 * Deletes multiple link entries by their IDs for the current user.
	 * @param ids An array of IDs of the link entries to delete.
	 * @returns A promise that resolves when the deletion is complete.
	 */
	async deleteLinks(ids: string[]): Promise<void> {
		if (!ids || ids.length === 0) {
			return; // Nothing to delete
		}
		const currentLinks = await this.getAllLinksForUser();
		const idsToDeleteSet = new Set(ids);
		const updatedLinks = currentLinks.filter((link) => !idsToDeleteSet.has(link.id));

		// No need to check if length changed, just update if there's a difference
		if (updatedLinks.length !== currentLinks.length) {
			await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
		} else {
			// Log if none of the provided IDs were found
			console.warn(`None of the provided IDs found for deletion: ${ids.join(', ')}`);
		}
	}

	/**
	 * Clears all link entries for the current user.
	 * @returns A promise that resolves when all entries are cleared.
	 */
	async clearAll(): Promise<void> {
		await this.kv.delete(this.linksKey);
	}
}
