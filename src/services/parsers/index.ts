import type { EntryDetails } from "../../../common/types";
import {
	isEventbriteUrl,
	isInstagramUrl,
	isLumaUrl,
	isMeetupUrl,
	isPartifulUrl,
	isRaUrl,
} from "../../../common/utils/url";
import { EventbriteParser } from "./eventbrite";
import { InstagramParser } from "./instagram";
import { LumaParser } from "./luma";
import { MeetupParser } from "./meetup";
import { PartifulParser } from "./partiful";
import { RaParser } from "./ra";

/**
 * Interface for website-specific content parsers.
 */
export interface Parser {
	/**
	 * Optional method to fetch content specifically for this parser type.
	 * Useful if special headers, request methods, or multiple steps are needed.
	 * @param url The URL to fetch content from.
	 * @returns A promise resolving to an object containing the fetched content and its type ('html' or 'json').
	 */
	fetchContent?(
		url: string,
	): Promise<{ content: string | Record<string, any>; type: "json" | "html" }>;

	/**
	 * Parse content that has already been fetched, avoiding duplicate fetching.
	 * @param content The already-fetched content.
	 * @param type The content type ('json' or 'html').
	 * @param url Optional source URL for context (e.g. img_index params).
	 * @returns The parsed LinkEntry details.
	 */
	parseContent(
		content: string | Record<string, any>,
		type: "json" | "html",
		url?: string,
	): EntryDetails | null;
}

/**
 * Registry for managing and retrieving website-specific parsers.
 */
export const ParserRegistry = {
	/**
	 * Retrieves a parser instance suitable for the given URL, if one exists.
	 * @param url The URL to find a parser for.
	 * @returns An instance of the appropriate Parser, or null if no specific parser is found.
	 */
	getParser(url: string): Parser | null {
		if (isInstagramUrl(url)) return new InstagramParser();
		if (isRaUrl(url)) return new RaParser();
		if (isEventbriteUrl(url)) return new EventbriteParser();
		if (isLumaUrl(url)) return new LumaParser();
		if (isMeetupUrl(url)) return new MeetupParser();
		if (isPartifulUrl(url)) return new PartifulParser();
		return null;
	},
};
