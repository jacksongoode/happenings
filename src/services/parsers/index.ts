import type { EntryDetails } from "../../../common/types";
import { isInstagramUrl } from "../../../common/utils/url-utils";
import { InstagramParser } from "./instagram";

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
	 * @returns The parsed LinkEntry details.
	 */
	parseContent(
		content: string | Record<string, any>,
		type: "json" | "html",
	): EntryDetails | null;
}

/**
 * Registry for managing and retrieving website-specific parsers.
 */
export class ParserRegistry {
	private static parsers = new Map<string, new () => Parser>([
		["instagram.com", InstagramParser],
	]);

	/**
	 * Retrieves a parser instance suitable for the given URL, if one exists.
	 * Currently only supports Instagram.
	 * @param url The URL to find a parser for.
	 * @returns An instance of the appropriate Parser, or null if no specific parser is found.
	 */
	static getParser(url: string): Parser | null {
		if (!isInstagramUrl(url)) return null;
		return new InstagramParser();
	}
}
