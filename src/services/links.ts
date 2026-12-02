import type {
	D1Database,
	KVNamespace,
	R2Bucket,
} from "@cloudflare/workers-types";
import { EVENT_CONSTANTS } from "../../common/constants";
import type { EntryDetails, LinkEntry } from "../../common/types";
import { parseDisplayDateTime } from "../../common/utils/datetime";
import { getMapLink } from "../../common/utils/event";
import { isValidUrl, safeJsonParse } from "../../common/utils/url";
import { normalizeEventUrlFull as normalizeEventUrl } from "../utils/url-server";
import type { ServerUser } from "../utils/auth";
import { forgetCachedDetails, isOver } from "./parse-cache";

const ENTRY_COLUMNS =
	"id, url, details_json, title, start_date, location_title, updated_at";

// D1 caps bound parameters at 100 per query; both passes below chunk well under that.
const DELETE_CHUNK_SIZE = 40;

/**
 * Service for managing user-scoped event data in Cloudflare D1 and associated assets in R2.
 * Normalized for high-reliability sorting and display.
 */
export class D1LinkService {
	static create(env: Env, user: ServerUser): D1LinkService {
		return new D1LinkService(
			env.DB as any,
			user,
			env.IMAGE_BUCKET as any,
			env.PUBLIC_WORKER_URL,
			env.HAPPENINGS as any,
		);
	}

	constructor(
		private db: D1Database,
		private user: ServerUser,
		private bucket?: R2Bucket,
		private publicUrl?: string,
		private cache?: KVNamespace,
	) {}

	/**
	 * Retrieves all link entries for the current user, sorted by date.
	 * Uses SQL columns for reliable ordering. Pass sessionId to resolve the user in SQL.
	 */
	public async getLinks(sessionId?: string): Promise<LinkEntry[]> {
		const owner = sessionId
			? "(SELECT user_id FROM sessions WHERE id = ?)"
			: "?";
		const { results } = await this.db
			.prepare(
				`SELECT ${ENTRY_COLUMNS} FROM happenings WHERE user_id = ${owner} ORDER BY start_date ASC, created_at DESC`,
			)
			.bind(sessionId ?? this.user.id)
			.all();

		return results.map((row: any) => this.mapRowToEntry(row));
	}

	public async getLinkById(id: string): Promise<LinkEntry | null> {
		const row = await this.db
			.prepare(
				`SELECT ${ENTRY_COLUMNS} FROM happenings WHERE user_id = ? AND id = ?`,
			)
			.bind(this.user.id, id)
			.first<any>();

		if (!row) return null;
		return this.mapRowToEntry(row);
	}

	private mapRowToEntry(row: any): LinkEntry {
		const details = safeJsonParse<EntryDetails>(row.details_json) ?? {};

		return {
			id: row.id,
			url: row.url,
			updatedAt: row.updated_at,
			details: {
				...details,
				title: row.title || details?.title,
				startDate: (row.start_date as string) || details?.startDate,
				location_title: row.location_title || details?.location_title,
			},
		};
	}

	/**
	 * Adds a new link entry, populating both normalized columns and the JSON blob.
	 */
	async addLink(
		url: string,
		details: EntryDetails,
		skipNormalize = false,
	): Promise<LinkEntry> {
		if (!skipNormalize && !isValidUrl(url)) {
			throw new Error("Invalid URL provided");
		}
		const normalized = skipNormalize ? url : normalizeEventUrl(url);

		// Check for duplicate
		const existing = await this.db
			.prepare(
				"SELECT id, url, details_json FROM happenings WHERE user_id = ? AND url = ?",
			)
			.bind(this.user.id, normalized)
			.first<any>();

		if (existing) {
			const parsedDetails =
				safeJsonParse<EntryDetails>(existing.details_json) ?? {};
			return {
				id: existing.id,
				url: existing.url,
				details: parsedDetails,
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

		const currentDetails =
			safeJsonParse<EntryDetails>(existing.details_json) ?? {};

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
		await this.deleteEntries(ids);
	}

	async clearAll(): Promise<void> {
		const { results } = await this.db
			.prepare("SELECT id FROM happenings WHERE user_id = ?")
			.bind(this.user.id)
			.all();

		await this.deleteEntries(results.map((row: any) => row.id as string));
	}

	/**
	 * Deletes entries and then the uploaded images nothing references any more.
	 * Rows go first, so the image pass only sees entries that survive.
	 * Parsed details stay cached for other users, except for events that are over.
	 */
	private async deleteEntries(ids: string[]): Promise<void> {
		const imageUrls = new Set<string>();
		const overUrls: string[] = [];

		for (let i = 0; i < ids.length; i += DELETE_CHUNK_SIZE) {
			const chunk = ids.slice(i, i + DELETE_CHUNK_SIZE);
			const placeholders = chunk.map(() => "?").join(",");

			const { results } = await this.db
				.prepare(
					`SELECT url, start_date, details_json FROM happenings WHERE user_id = ? AND id IN (${placeholders})`,
				)
				.bind(this.user.id, ...chunk)
				.all();

			for (const row of results) {
				const imageUrl = this.uploadedImageUrl(row.details_json as string);
				if (imageUrl) imageUrls.add(imageUrl);
				const details = safeJsonParse<EntryDetails>(row.details_json as string);
				if (
					isOver({
						...details,
						startDate: (row.start_date as string) || details?.startDate,
					})
				)
					overUrls.push(row.url as string);
			}

			await this.db
				.prepare(
					`DELETE FROM happenings WHERE user_id = ? AND id IN (${placeholders})`,
				)
				.bind(this.user.id, ...chunk)
				.run();
		}

		await this.deleteUnreferencedImages([...imageUrls]);
		await forgetCachedDetails(this.cache, overUrls);
	}

	/** The entry's own uploaded image URL, if it points at this worker's R2 uploads. */
	private uploadedImageUrl(detailsJson: string): string | null {
		const details = safeJsonParse<EntryDetails>(detailsJson);
		const imageUrl = details?.image || details?.url;
		if (!imageUrl || imageUrl.length >= 2000) return null;
		if (!imageUrl.includes("/images/uploads/")) return null;

		const ownUpload =
			!imageUrl.startsWith("http") ||
			(this.publicUrl && imageUrl.startsWith(this.publicUrl));
		return ownUpload ? imageUrl : null;
	}

	/** Deletes the given images in one R2 call, keeping any that another entry still uses. */
	private async deleteUnreferencedImages(imageUrls: string[]): Promise<void> {
		if (!this.bucket || imageUrls.length === 0) return;

		const referenced = new Set<string>();
		for (let i = 0; i < imageUrls.length; i += DELETE_CHUNK_SIZE) {
			const chunk = imageUrls.slice(i, i + DELETE_CHUNK_SIZE);
			const placeholders = chunk.map(() => "?").join(",");
			const { results } = await this.db
				.prepare(
					`SELECT url AS reference FROM happenings WHERE url IN (${placeholders})
					UNION
					SELECT json_extract(details_json, '$.image') FROM happenings WHERE json_extract(details_json, '$.image') IN (${placeholders})`,
				)
				.bind(...chunk, ...chunk)
				.all();

			for (const row of results) referenced.add(row.reference as string);
		}

		const keys = imageUrls
			.filter((url) => !referenced.has(url))
			.map((url) => url.split("/images/")[1]);

		if (keys.length > 0) {
			console.debug(`Deleting ${keys.length} unreferenced R2 image(s)`);
			await this.bucket.delete(keys);
		}
	}
}
