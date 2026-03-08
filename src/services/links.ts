import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { EVENT_CONSTANTS } from "../../common/constants";
import type { EntryDetails, LinkEntry } from "../../common/types";
import { parseDisplayDateTime } from "../../common/utils/datetime";
import { getMapLink } from "../../common/utils/event";
import { isValidUrl } from "../../common/utils/url";
import { normalizeEventUrlFull as normalizeEventUrl } from "../utils/url-server";
import type { ServerUser } from "../utils/auth";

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
				"SELECT id, url, details_json, title, start_date, location_title, updated_at FROM happenings WHERE user_id = ? ORDER BY start_date ASC, created_at DESC",
			)
			.bind(this.user.id)
			.all();

		return results.map((row: any) => this.mapRowToEntry(row));
	}

	/**
	 * Retrieves a single link entry by ID for the current user.
	 */
	public async getLinkById(id: string): Promise<LinkEntry | null> {
		const row = await this.db
			.prepare(
				"SELECT id, url, details_json, title, start_date, location_title, updated_at FROM happenings WHERE user_id = ? AND id = ?",
			)
			.bind(this.user.id, id)
			.first<any>();

		if (!row) return null;
		return this.mapRowToEntry(row);
	}

	private mapRowToEntry(row: any): LinkEntry {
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
			updatedAt: row.updated_at,
			details: {
				...details,
				title: row.title || details?.title,
				startDate: row.start_date || details?.startDate,
				location_title: row.location_title || details?.location_title,
			},
		};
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

		const newId = crypto.randomUUID();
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
		const mapLinkToUpdate =
			"location" in details
				? getMapLink(details.location)
				: currentDetails.mapLink;

		// Recalculate structured date/time fields if needed
		let dateTimeUpdates: Partial<EntryDetails> = {};
		if ("date" in details || "time" in details) {
			const { startDate, endDate, startTime, endTime, sortDateTime } =
				parseDisplayDateTime(
					details.date ?? currentDetails.date,
					details.time ?? currentDetails.time,
				);

			dateTimeUpdates = {
				startDate,
				endDate,
				startTime,
				endTime,
				sortDateTime,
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
			await this.deleteR2ImageIfPresent(row.details_json as string, ids);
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
			.prepare("SELECT id, details_json FROM happenings WHERE user_id = ?")
			.bind(this.user.id)
			.all();

		const ids = results.map((row: any) => row.id as string);

		for (const row of results) {
			await this.deleteR2ImageIfPresent(row.details_json as string, ids);
		}

		await this.db
			.prepare("DELETE FROM happenings WHERE user_id = ?")
			.bind(this.user.id)
			.run();
	}

	/**
	 * Internal helper to delete an R2 image if the details contains an R2 URL.
	 */
	private async deleteR2ImageIfPresent(
		detailsJson: string,
		excludeIds: string[] = [],
	): Promise<void> {
		if (!this.bucket) return;

		try {
			const details = JSON.parse(detailsJson) as EntryDetails;
			const imageUrl = details.image || details.url;
			if (!imageUrl) return;

			if (
				imageUrl.includes("/images/uploads/") &&
				(!imageUrl.startsWith("http") ||
					(this.publicUrl && imageUrl.startsWith(this.publicUrl)))
			) {
				const key = imageUrl.split("/images/")[1];
				if (key && imageUrl.length < 2000) {
					// Check if any other happening still references this image URL safely without LIKE
					const excludePlaceholders = excludeIds.map(() => "?").join(",");
					const excludeClause =
						excludeIds.length > 0
							? `AND id NOT IN (${excludePlaceholders})`
							: "";

					const otherReference = await this.db
						.prepare(
							`SELECT id FROM happenings WHERE (url = ? OR json_extract(details_json, '$.image') = ? OR json_extract(details_json, '$.previewThumbnail') = ?) ${excludeClause} LIMIT 1`,
						)
						.bind(imageUrl, imageUrl, imageUrl, ...excludeIds)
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
