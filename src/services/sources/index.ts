import type { EntryDetails } from "../../../common/types";
import { isInstagramUrl } from "../../../common/utils/url";
import { instagram } from "./instagram";

/** One thing a subscribed page lists, e.g. a post or a calendar event. */
export interface SourceItem {
	/** Identity of the entry it becomes; fetched and parsed when there is no `text`. */
	url: string;
	/** When it appeared (ms); items at or before a subscriber's cursor are skipped. */
	at: number;
	/** Content for the AI parser instead of fetching `url`. */
	text?: string;
	/** Remote image to keep with the entry. */
	image?: string;
	/** Already structured (e.g. an ICS event), so the AI parser is skipped. */
	details?: EntryDetails;
}

/**
 * A kind of page that can be subscribed to. Each kind is one module here,
 * plus its URL rule in `subscriptionUrl`.
 */
export interface Source {
	/**
	 * Reads the page: its display label, an optional remote icon for its events
	 * (otherwise the site favicon is used) and recent items that may be events.
	 */
	poll(
		url: string,
		env: Env,
	): Promise<{ label: string; icon?: string; items: SourceItem[] }>;
}

const SOURCES: [(url: string) => boolean, Source][] = [
	[isInstagramUrl, instagram],
];

export const getSource = (url: string): Source | undefined =>
	SOURCES.find(([matches]) => matches(url))?.[1];
