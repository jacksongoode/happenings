import { normalizeEventUrl, isValidUrl, compareUrls } from '../utils/url-utils';
import { User } from '../utils/auth';

export interface LinkEntry {
	url: string;
	details?: {
		title: string;
		date: string;
		time: string;
		location: string;
		organizer: string;
		description: string;
		price: string;
		image?: string;
		accessibility_caption?: string;
		// Additional properties for Instagram parser
		error?: string;
		hashtags?: string[];
		mentions?: string[];
		media?: Record<string, any>[];
		user?: Record<string, any>;
	};
}

export class KVLinkService {
	private userId: string;

	constructor(
		private kv: KVNamespace,
		user?: User,
	) {
		// Default to anonymous user if none provided
		this.userId = user?.id || 'anonymous';
	}

	// Helper to get user-specific key
	private getUserKey(key: string): string {
		return `user:${this.userId}:${key}`;
	}

	// Helper to get analysis cache key
	private getAnalysisKey(url: string): string {
		return this.getUserKey(`analysis:${normalizeEventUrl(url)}`);
	}

	/**
	 * Get all links for the current user
	 */
	async getLinks(): Promise<LinkEntry[]> {
		try {
			const data = await this.kv.get(this.getUserKey('links'), 'json');
			return Array.isArray(data) ? data : [];
		} catch (error) {
			console.error('Error getting links:', error);
			return [];
		}
	}

	/**
	 * Add a new link
	 */
	async addLink(url: string): Promise<LinkEntry[]> {
		if (!isValidUrl(url)) {
			throw new Error('Invalid URL format');
		}

		const normalizedUrl = normalizeEventUrl(url);
		const entries = await this.getLinks();

		// Check for duplicates
		if (!entries.some((entry) => compareUrls(entry.url, normalizedUrl))) {
			entries.push({ url: normalizedUrl });
			await this.kv.put(this.getUserKey('links'), JSON.stringify(entries));
		}

		return entries;
	}

	/**
	 * Update link details
	 */
	async updateLinkDetails(url: string, details: LinkEntry['details']): Promise<LinkEntry[]> {
		if (!isValidUrl(url)) {
			throw new Error('Invalid URL format');
		}

		if (!details?.title || !details?.date) {
			throw new Error('Invalid event details: title and date are required');
		}

		const entries = await this.getLinks();
		const normalizedUrl = normalizeEventUrl(decodeURIComponent(url));
		const entry = entries.find((e) => compareUrls(e.url, normalizedUrl));

		if (!entry) {
			throw new Error('Link not found');
		}

		// Update the entry
		entry.details = details;
		await this.kv.put(this.getUserKey('links'), JSON.stringify(entries));

		return entries;
	}

	/**
	 * Delete a link
	 */
	async deleteLink(url: string): Promise<LinkEntry[]> {
		if (!isValidUrl(url)) {
			throw new Error('Invalid URL format');
		}

		const entries = await this.getLinks();
		const normalizedUrl = normalizeEventUrl(decodeURIComponent(url));
		const filtered = entries.filter((entry) => !compareUrls(entry.url, normalizedUrl));

		// Only update KV if we actually removed something
		if (filtered.length !== entries.length) {
			await this.kv.put(this.getUserKey('links'), JSON.stringify(filtered));

			// Try to clean up the analysis cache - don't wait for it
			try {
				await this.kv.delete(this.getAnalysisKey(normalizedUrl));
			} catch {
				// Ignore errors on cache cleanup
			}
		}

		return filtered;
	}

	/**
	 * Clear all links for the current user
	 */
	async clearAll(): Promise<LinkEntry[]> {
		try {
			const links = await this.getLinks();

			// Delete the main links list
			await this.kv.put(this.getUserKey('links'), JSON.stringify([]));

			// Clean up analysis cache in the background
			Promise.all(
				links.map((link) =>
					this.kv.delete(this.getAnalysisKey(link.url)).catch(() => {
						/* Ignore errors */
					}),
				),
			).catch((err) => console.error('Background cache cleanup error:', err));

			return [];
		} catch (error) {
			console.error('Error clearing links:', error);
			throw error;
		}
	}
}
