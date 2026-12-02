import type { KVNamespace } from "@cloudflare/workers-types";
import type { EntryDetails } from "../../common/types";
import { isDateInPast } from "../../common/utils/datetime";
import { isTextSource } from "../../common/utils/url";
import { normalizeEventUrlFull } from "../utils/url-server";

/**
 * Parsed details by source URL, shared by every user: a link someone else
 * already added is returned without fetching or calling a model.
 */
export const PARSE_CACHE_TTL = 30 * 24 * 3600;

export const parseCacheKey = (url: string) =>
	`parsed:${isTextSource(url) ? url : normalizeEventUrlFull(url)}`;

/** Whether the event is over; only these stop being worth keeping around. */
export const isOver = (details?: Partial<EntryDetails>) =>
	!details?.isRepeating && isDateInPast(details?.endDate || details?.startDate);

export const getCachedDetails = async (
	kv: KVNamespace | undefined,
	url: string,
): Promise<EntryDetails | null> =>
	(await kv?.get<EntryDetails>(parseCacheKey(url), "json").catch(() => null)) ??
	null;

/** Caches a successful parse; failed parses and events already over are not kept. */
export const cacheDetails = async (
	kv: KVNamespace | undefined,
	url: string,
	details: EntryDetails | null | undefined,
): Promise<void> => {
	if (!kv || !details?.startDate || details.isEvent === false) return;
	if (isOver(details)) return;
	await kv
		.put(parseCacheKey(url), JSON.stringify(details), {
			expirationTtl: PARSE_CACHE_TTL,
		})
		.catch((err) => console.warn("Parse cache write failed:", err));
};

export const forgetCachedDetails = async (
	kv: KVNamespace | undefined,
	urls: string[],
): Promise<void> => {
	if (!kv) return;
	await Promise.all(
		urls.map((url) =>
			kv.delete(parseCacheKey(url)).catch((err) => {
				console.warn("Parse cache delete failed:", err);
			}),
		),
	);
};
