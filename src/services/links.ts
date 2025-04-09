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

export class KVLinkService {
	private kv: KVNamespace;
	// Use ServerUser type for the user property
	private user: ServerUser;
	private linksKey: string;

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

	async getLinks(): Promise<LinkEntry[]> {
		return this.getAllLinksForUser();
	}

	async addLink(url: string): Promise<LinkEntry> {
		if (!isValidUrl(url)) {
			throw new Error('Invalid URL provided');
		}
		const normalized = normalizeEventUrl(url);
		const currentLinks = await this.getAllLinksForUser();

		// Check for duplicate URL (optional, maybe allow duplicates if IDs are primary keys)
		const existingEntry = currentLinks.find(link => compareUrls(link.url, normalized));
		if (existingEntry) {
			console.log(`Link already exists: ${normalized}. Returning existing entry.`);
			// Depending on requirements, you might throw an error or return the existing one
			// For now, let's return the existing one to avoid silent failures
			return existingEntry;
			// throw new Error('Link already exists');
		}

		const newId = uuidv4(); // Generate unique ID
		const newEntry: LinkEntry = { id: newId, url: normalized, details: null };
		const updatedLinks = [newEntry, ...currentLinks];
		await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
		return newEntry; // Return only the new entry
	}

	async updateLinkDetails(id: string, details: Partial<EntryDetails>): Promise<LinkEntry> {
		const currentLinks = await this.getAllLinksForUser();
		const linkIndex = currentLinks.findIndex(link => link.id === id);

		if (linkIndex === -1) {
			throw new Error(`Link with ID ${id} not found for update`);
		}

		// Get the entry to update
		const entryToUpdate = currentLinks[linkIndex];

		// Regenerate mapLink if location is being updated
		let mapLink: string | undefined = entryToUpdate.details?.mapLink; // Preserve existing if not changed
		if (details.hasOwnProperty('location')) { // Check if location is explicitly in the updates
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

	async deleteLink(id: string): Promise<void> {
		const currentLinks = await this.getAllLinksForUser();
		const updatedLinks = currentLinks.filter(link => link.id !== id);

		if (updatedLinks.length === currentLinks.length) {
			// Optionally throw error or just log if not found
			console.warn(`Link with ID ${id} not found for deletion.`);
			// throw new Error(`Link with ID ${id} not found for deletion`);
			return; // No changes needed
		}

		await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
	}

	async clearAll(): Promise<void> {
		await this.kv.delete(this.linksKey);
	}
}
