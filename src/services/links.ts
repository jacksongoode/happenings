import type {
	D1Database,
	KVNamespace,
	R2Bucket,
} from "@cloudflare/workers-types";
import { v4 as uuidv4 } from "uuid";
import { EVENT_CONSTANTS } from "../../common/constants";
import type { EntryDetails, LinkEntry } from "../../common/types";
import { parseDisplayDateTime } from "../../common/utils/datetime-utils";
import { getMapLink } from "../../common/utils/event-utils";
import { isValidUrl, normalizeEventUrl } from "../../common/utils/url-utils";
import type { ServerUser } from "../utils/auth-utils";

/**
 * Service for managing user-scoped event data in Cloudflare D1 and associated assets in R2.
 * Normalized for high-reliability sorting and display.
 */
export class D1LinkService {
	/**
	 * Factory method to create a D1LinkService with all dependencies from the environment.
	 */
	static create(env: Env, user: ServerUser): D1LinkService {
		return new D1LinkService(
			env.DB as any,
			user,
			env.IMAGE_BUCKET as any,
			env.PUBLIC_WORKER_URL,
		);
	}

	constructor(
		private db: D1Database,
		private user: ServerUser,
		private bucket?: R2Bucket,
		private publicUrl?: string,
	) {}

	/**
	 * Retrieves all link entries for the current user, sorted by date.
	 * Uses SQL columns for reliable ordering.
	 * @returns A promise resolving to an array of LinkEntry objects.
	 */
	public async getLinks(): Promise<LinkEntry[]> {
		const { results } = await this.db
			.prepare(
				"SELECT id, url, details_json, title, start_date, location_title FROM happenings WHERE user_id = ? ORDER BY start_date ASC, created_at DESC",
			)
			.bind(this.user.id)
			.all();

		return results.map((row: any) => {
			let details: any = {};
			try {
				if (row.details_json) {
					details = JSON.parse(row.details_json);
				}
			} catch (e) {
				console.error(`Failed to parse details for event ${row.id}`, e);
			}

			// Overlay normalized columns to ensure sync with SQL authority
			return {
				id: row.id,
				url: row.url,
				details: {
					...details,
					title: row.title || details?.title,
					startDate: row.start_date || details?.startDate,
					location_title: row.location_title || details?.location_title,
				},
			};
		});
	}

	/**
	 * Adds a new link entry.
	 * Populates both normalized columns and the JSON blob.
	 */
	async addLink(url: string, details: EntryDetails): Promise<LinkEntry> {
		if (!isValidUrl(url)) {
			throw new Error("Invalid URL provided");
		}
		const normalized = normalizeEventUrl(url);

		// Check for duplicate
		const existing = await this.db
			.prepare(
				"SELECT id, url, details_json FROM happenings WHERE user_id = ? AND url = ?",
			)
			.bind(this.user.id, normalized)
			.first<any>();

		if (existing) {
			return {
				id: existing.id,
				url: existing.url,
				details: JSON.parse(existing.details_json),
			};
		}

		const mapLink = getMapLink(details.location);
		const completeDetails: EntryDetails = {
			...details,
			mapLink,
		};

		const newId = uuidv4();
		const locationTitle =
			details.location_title || details.location?.split(",")[0] || "";

		await this.db
			.prepare(
				"INSERT INTO happenings (id, user_id, url, title, start_date, location_title, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
			)
			.bind(
				newId,
				this.user.id,
				normalized,
				details.title || "",
				details.startDate || EVENT_CONSTANTS.SQL_FALLBACK_DATE,
				locationTitle,
				JSON.stringify(completeDetails),
			)
			.run();

		return {
			id: newId,
			url: normalized,
			details: completeDetails,
		};
	}

	/**
	 * Updates the details of an existing link entry.
	 */
	async updateLinkDetails(
		id: string,
		details: Partial<EntryDetails>,
	): Promise<LinkEntry> {
		const existing = await this.db
			.prepare(
				"SELECT details_json, url FROM happenings WHERE id = ? AND user_id = ?",
			)
			.bind(id, this.user.id)
			.first<any>();

		if (!existing) {
			throw new Error(`Link with ID ${id} not found for update`);
		}

		const currentDetails = JSON.parse(existing.details_json);

		// Regenerate mapLink if location is updated
		let mapLinkToUpdate = currentDetails.mapLink;
		if (Object.hasOwn(details, "location")) {
			mapLinkToUpdate = getMapLink(details.location);
		}

		// Recalculate structured date/time fields if needed
		let dateTimeUpdates: Partial<EntryDetails> = {};
		if (Object.hasOwn(details, "date") || Object.hasOwn(details, "time")) {
			const dateToRecalculate =
				details.date !== undefined ? details.date : currentDetails.date;
			const timeToRecalculate =
				details.time !== undefined ? details.time : currentDetails.time;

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

		const updatedDetails: EntryDetails = {
			...currentDetails,
			...details,
			...dateTimeUpdates,
			mapLink: mapLinkToUpdate,
		};

		const locationTitle =
			updatedDetails.location_title ||
			updatedDetails.location?.split(",")[0] ||
			"";

		await this.db
			.prepare(
				"UPDATE happenings SET title = ?, start_date = ?, location_title = ?, details_json = ? WHERE id = ? AND user_id = ?",
			)
			.bind(
				updatedDetails.title || "",
				updatedDetails.startDate || EVENT_CONSTANTS.SQL_FALLBACK_DATE,
				locationTitle,
				JSON.stringify(updatedDetails),
				id,
				this.user.id,
			)
			.run();

		return {
			id,
			url: existing.url,
			details: updatedDetails,
		};
	}

	/**
	 * Deletes a link entry and its associated R2 image if applicable.
	 */
	async deleteLink(id: string): Promise<void> {
		const existing = await this.db
			.prepare(
				"SELECT details_json FROM happenings WHERE id = ? AND user_id = ?",
			)
			.bind(id, this.user.id)
			.first<any>();

		if (!existing) {
			throw new Error(`Link with ID ${id} not found for deletion.`);
		}

		// Cleanup R2 if needed
		await this.deleteR2ImageIfPresent(existing.details_json);

		await this.db
			.prepare("DELETE FROM happenings WHERE id = ? AND user_id = ?")
			.bind(id, this.user.id)
			.run();
	}

	/**
	 * Deletes multiple link entries and their associated R2 images.
	 */
	async deleteLinks(ids: string[]): Promise<void> {
		if (!ids || ids.length === 0) return;

		const placeholders = ids.map(() => "?").join(",");

		// Find all affected happenings to check for R2 images
		const { results } = await this.db
			.prepare(
				`SELECT details_json FROM happenings WHERE user_id = ? AND id IN (${placeholders})`,
			)
			.bind(this.user.id, ...ids)
			.all();

		for (const row of results) {
			await this.deleteR2ImageIfPresent(row.details_json as string);
		}

		await this.db
			.prepare(
				`DELETE FROM happenings WHERE user_id = ? AND id IN (${placeholders})`,
			)
			.bind(this.user.id, ...ids)
			.run();
	}

	/**
	 * Clears all link entries and all associated R2 images for the current user.
	 */
	async clearAll(): Promise<void> {
		const { results } = await this.db
			.prepare("SELECT details_json FROM happenings WHERE user_id = ?")
			.bind(this.user.id)
			.all();

		for (const row of results) {
			await this.deleteR2ImageIfPresent(row.details_json as string);
		}

		await this.db
			.prepare("DELETE FROM happenings WHERE user_id = ?")
			.bind(this.user.id)
			.run();
	}

	/**
	 * Internal helper to delete an R2 image if the details contains an R2 URL.
	 */
	private async deleteR2ImageIfPresent(detailsJson: string): Promise<void> {
		if (!this.bucket) return;

		try {
			const details = JSON.parse(detailsJson) as EntryDetails;
			const imageUrl = details.image || details.url;
			if (!imageUrl) return;

			// Logic: Verify if URL is hosted on our worker or is a relative path
			const isOurWorkerUrl =
				this.publicUrl && imageUrl.startsWith(this.publicUrl);
			const isRelativeImagePath =
				!imageUrl.startsWith("http") && imageUrl.includes("/images/uploads/");
			const containsUploadPath = imageUrl.includes("/images/uploads/");

			if ((isOurWorkerUrl || isRelativeImagePath) && containsUploadPath) {
				const key = imageUrl.split("/images/")[1];
				if (key) {
					// Check if any other happening still references this image URL
					const otherReference = await this.db
						.prepare(
							"SELECT id FROM happenings WHERE details_json LIKE ? LIMIT 1",
						)
						.bind(`%${imageUrl}%`)
						.first();

					if (!otherReference) {
						console.debug(`Deleting orphaned R2 image: ${key}`);
						await this.bucket.delete(key);
					} else {
						console.debug(
							`Skipping R2 deletion; image still referenced: ${key}`,
						);
					}
				}
			}
		} catch (e) {
			console.error("Failed to cleanup R2 image during deletion:", e);
		}
	}
}

/**
 * Service for caching favicons in KV.
 */
export class FaviconService {
	private static readonly CACHE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

	constructor(private kv: KVNamespace) {}

	/**
	 * Retrieves a cached favicon for a domain.
	 * @param domain The domain name.
	 * @returns The base64 favicon or null.
	 */
	public async getFavicon(domain: string): Promise<string | null> {
		return this.kv.get(`favicon:${domain}`);
	}

	/**
	 * Stores a favicon in the cache.
	 * @param domain The domain name.
	 * @param faviconDataUrl The base64 favicon data.
	 */
	public async setFavicon(
		domain: string,
		faviconDataUrl: string,
	): Promise<void> {
		await this.kv.put(`favicon:${domain}`, faviconDataUrl, {
			expirationTtl: FaviconService.CACHE_TTL_SECONDS,
		});
	}
}
