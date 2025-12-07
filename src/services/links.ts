import type { KVNamespace } from "@cloudflare/workers-types";
import { v4 as uuidv4 } from "uuid";
import type { EntryDetails, LinkEntry } from "../../common/types";
import {
	compareUrls,
	isValidUrl,
	normalizeEventUrl,
} from "../../common/utils/url-utils";
import type { ServerUser } from "../utils/auth-utils";
import { parseDisplayDateTime } from "../utils/datetime-utils";

/**
 * Service class for managing LinkEntry data stored in Cloudflare KV Namespace.
 * Handles operations based on the authenticated user context.
 */
export class KVLinkService {
	private kv: KVNamespace;
	private user: ServerUser;
	private linksKey: string;

	private static readonly FAVICON_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

	/**
	 * Creates an instance of KVLinkService.
	 * @param kv The KVNamespace instance.
	 * @param user The authenticated user (optional, defaults to anonymous).
	 */
	constructor(kv: KVNamespace, user?: ServerUser) {
		this.kv = kv;
		this.user = user || {
			id: "anonymous",
			username: "anonymous",
			isAuthenticated: false,
		}; // Default to anonymous
		this.linksKey =
			this.user.id === "anonymous"
				? "links:anonymous"
				: `links:${this.user.id}`;
	}

	/**
	 * Retrieves all link entries for the current user.
	 * @returns A promise resolving to an array of LinkEntry objects.
	 */
	public async getLinks(): Promise<LinkEntry[]> {
		return JSON.parse((await this.kv.get(this.linksKey)) || "[]");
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
		// Standard URL validation
		if (!isValidUrl(url)) {
			throw new Error("Invalid URL provided");
		}
		const normalized = normalizeEventUrl(url);
		const currentLinks = await this.getLinks();

		// Check if a link with the same normalized URL already exists
		const existingEntry = currentLinks.find((link) =>
			compareUrls(link.url, normalized),
		);
		if (existingEntry) {
			throw new Error("Link already exists"); // Duplicate check
		}

		const mapLink = this._generateMapLink(details.location);

		const completeDetails: EntryDetails = {
			...details,
			mapLink,
		};

		const newId = uuidv4();
		const newEntry: LinkEntry = {
			id: newId,
			url: normalized,
			details: completeDetails,
		};

		const updatedLinks = [newEntry, ...currentLinks]; // Prepend new entry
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
	async updateLinkDetails(
		id: string,
		details: Partial<EntryDetails>,
	): Promise<LinkEntry> {
		const currentLinks = await this.getLinks();
		const linkIndex = currentLinks.findIndex((link) => link.id === id);

		if (linkIndex === -1) {
			throw new Error(`Link with ID ${id} not found for update`);
		}

		const entryToUpdate = currentLinks[linkIndex];

		// Regenerate mapLink if location is being updated
		let mapLinkToUpdate: string | undefined = entryToUpdate.details?.mapLink;
		if (Object.hasOwn(details, "location")) {
			mapLinkToUpdate = this._generateMapLink(details.location);
		}

		// Recalculate structured date/time fields if date or time is being updated
		let dateTimeUpdates: Partial<EntryDetails> = {};
		if (Object.hasOwn(details, "date") || Object.hasOwn(details, "time")) {
			const dateToRecalculate =
				details.date !== undefined ? details.date : entryToUpdate.details?.date;
			const timeToRecalculate =
				details.time !== undefined ? details.time : entryToUpdate.details?.time;

			const recalculated = parseDisplayDateTime(
				dateToRecalculate,
				timeToRecalculate,
			);

			dateTimeUpdates = {
				startDate: recalculated.startDate,
				endDate: recalculated.endDate,
				startTime: recalculated.startTime,
				endTime: recalculated.endTime,
				sortDateTime: recalculated.sortDateTime,
			};
		}

		// Merge existing details with new details
		const updatedDetails: EntryDetails = {
			...(entryToUpdate.details || {}),
			...details,
			...dateTimeUpdates, // Apply recalculated date/time fields
			mapLink: mapLinkToUpdate, // Overwrite mapLink
		};

		const updatedEntry: LinkEntry = {
			...entryToUpdate,
			details: updatedDetails,
		};

		currentLinks[linkIndex] = updatedEntry;

		await this.kv.put(this.linksKey, JSON.stringify(currentLinks));

		return updatedEntry;
	}

	/**
	 * Deletes a link entry by its ID for the current user.
	 * Does nothing if the link entry is not found.
	 * @param id The ID of the link entry to delete.
	 * @returns A promise that resolves when the deletion is complete.
	 */
	async deleteLink(id: string): Promise<void> {
		const currentLinks = await this.getLinks();
		const initialLength = currentLinks.length;
		const updatedLinks = currentLinks.filter((link) => link.id !== id);

		if (updatedLinks.length === initialLength) {
			// Throw an error if the ID was not found
			throw new Error(`Link with ID ${id} not found for deletion.`);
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
			return;
		}
		const currentLinks = await this.getLinks();
		const idsToDeleteSet = new Set(ids);
		const updatedLinks = currentLinks.filter(
			(link) => !idsToDeleteSet.has(link.id),
		);

		if (updatedLinks.length !== currentLinks.length) {
			await this.kv.put(this.linksKey, JSON.stringify(updatedLinks));
		} else {
			console.warn(
				`None of the provided IDs found for deletion: ${ids.join(", ")}`,
			); // Log if no IDs matched
		}
	}

	/**
	 * Clears all link entries for the current user.
	 * @returns A promise that resolves when all entries are cleared.
	 */
	async clearAll(): Promise<void> {
		await this.kv.delete(this.linksKey);
	}

	private _generateMapLink(location?: string): string | undefined {
		return location?.trim()
			? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`
			: undefined;
	}

	/**
	 * Gets the cache key for a favicon based on the user's ID and domain.
	 * @param domain The domain name.
	 * @returns The cache key for the favicon.
	 */
	private getFaviconKey(domain: string): string {
		const userId = this.user.id === "anonymous" ? "anonymous" : this.user.id;
		return `favicon:${userId}:${domain}`;
	}

	/**
	 * Retrieves a cached favicon for a domain.
	 * @param domain The domain name.
	 * @returns A promise resolving to the base64 data URL of the favicon, or null if not found.
	 */
	public async getFavicon(domain: string): Promise<string | null> {
		const key = this.getFaviconKey(domain);
		return this.kv.get(key);
	}

	/**
	 * Stores a favicon in the cache.
	 * @param domain The domain name.
	 * @param faviconDataUrl The base64 data URL of the favicon.
	 * @returns A promise that resolves when the favicon is stored.
	 */
	public async setFavicon(
		domain: string,
		faviconDataUrl: string,
	): Promise<void> {
		const key = this.getFaviconKey(domain);
		// Store favicons with a TTL, e.g., 30 days, to allow for updates
		// Expiration TTL is in seconds. 30 days = 30 * 24 * 60 * 60 = 2,592,000 seconds.
		await this.kv.put(key, faviconDataUrl, {
			expirationTtl: KVLinkService.FAVICON_CACHE_TTL_SECONDS,
		});
	}
}
