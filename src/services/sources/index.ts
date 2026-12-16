import {
	icsFeedUrl,
	isInstagramUrl,
	isLumaUrl,
} from "../../../common/utils/url";
import { ics } from "./ics";
import { instagram } from "./instagram";
import { luma } from "./luma";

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
}

/**
 * A kind of page that can be subscribed to. Each kind is one module here,
 * plus its URL rule in `subscriptionUrl` (or, for Luma, in `/subscribe`).
 */
export interface Source {
	/**
	 * Reads the page: its display label, an optional remote icon for its events
	 * (otherwise the site favicon is used) and recent items that may be events.
	 * `timezone` is the one their times are parsed in.
	 */
	poll(
		url: string,
		env: Env,
		timezone?: string,
	): Promise<{
		label: string;
		icon?: string;
		/** Every item is an event, so none is screened first. */
		events?: boolean;
		items: SourceItem[];
	}>;
}

const SOURCES: [(url: string) => boolean, Source][] = [
	[isInstagramUrl, instagram],
	[(url) => !!icsFeedUrl(url), ics],
	[isLumaUrl, luma],
];

export const getSource = (url: string): Source | undefined =>
	SOURCES.find(([matches]) => matches(url))?.[1];
