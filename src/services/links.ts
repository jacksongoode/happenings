import { normalizeEventUrl, isValidUrl, compareUrls } from '../../common/utils/url-utils';
// Import the shared Entry/EntryDetails types
import type { LinkEntry, EntryDetails } from '../../common/types';
// Import the ServerUser type alias from the correct file
import type { ServerUser } from '../utils/auth-utils';
import { KVNamespace } from '@cloudflare/workers-types';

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

	async addLink(url: string): Promise<LinkEntry[]> {
		if (!isValidUrl(url)) {
			throw new Error('Invalid URL provided');
		}
		const normalized = normalizeEventUrl(url);
		const currentLinks = await this.getAllLinksForUser();

		if (currentLinks.some(link => compareUrls(link.url, normalized))) {
			console.log(`Link already exists: ${normalized}`);
			return currentLinks; // Return current links if already present
		}

		const newEntry: LinkEntry = { url: normalized, details: null };
		const updatedLinks = [newEntry, ...currentLinks];
		await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
		return updatedLinks;
	}

	async updateLinkDetails(url: string, details: Partial<EntryDetails>): Promise<LinkEntry[]> {
		const normalized = normalizeEventUrl(url);
		const currentLinks = await this.getAllLinksForUser();
		const linkIndex = currentLinks.findIndex(link => compareUrls(link.url, normalized));

		if (linkIndex === -1) {
			throw new Error('Link not found for update');
		}

		// Regenerate mapLink if location is being updated
		if (details.location) {
			details.mapLink = details.location.trim()
				? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(details.location)}`
				: undefined;
		} else if (details.hasOwnProperty('location') && !details.location) {
			// If location is explicitly set to empty/null/undefined, clear the mapLink
			details.mapLink = undefined;
		}

		// Merge existing details with new details
		const existingDetails = currentLinks[linkIndex].details || {};
		// Ensure the details being saved conform to the EntryDetails structure
		currentLinks[linkIndex].details = { ...existingDetails, ...details } as EntryDetails;

		await this.kv.put(this.linksKey, JSON.stringify(currentLinks));
		return currentLinks;
	}

	async deleteLink(url: string): Promise<LinkEntry[]> {
		const normalized = normalizeEventUrl(url);
		const currentLinks = await this.getAllLinksForUser();
		const updatedLinks = currentLinks.filter(link => !compareUrls(link.url, normalized));

		if (updatedLinks.length === currentLinks.length) {
			console.log(`Link not found for deletion: ${normalized}`);
			// Optionally throw error or just return current state
			// throw new Error('Link not found for deletion');
			return currentLinks;
		}

		await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
		return updatedLinks;
	}

	async clearAll(): Promise<LinkEntry[]> {
		await this.kv.delete(this.linksKey);
		return [];
	}
}
