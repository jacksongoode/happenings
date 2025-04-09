import { isInstagramUrl } from '../../../common/utils/url-utils';
import { InstagramParser } from './instagram';
import type { EntryDetails } from '../../../common/types';

/**
 * Interface for website-specific content parsers.
 */
export interface Parser {
	/**
	 * Parses the fetched content (HTML or JSON) to extract event details.
	 * @param content The content fetched from the URL (either raw HTML string or parsed JSON object).
	 * @returns An object containing the extracted EntryDetails, or null if parsing fails.
	 */
	parse(content: string | Record<string, any>): EntryDetails | null;

	/**
	 * Optional method to fetch content specifically for this parser type.
	 * Useful if special headers, request methods, or multiple steps are needed.
	 * @param url The URL to fetch content from.
	 * @returns A promise resolving to an object containing the fetched content and its type ('html' or 'json').
	 */
	fetchContent?(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }>;

	/**
	 * Optional method to format the fetched or parsed data specifically for the AI prompt.
	 * @param data The raw fetched data or pre-parsed details.
	 * @param parsedDetails Optional pre-parsed details if available.
	 * @returns A string formatted for the AI prompt.
	 */
	formatForAI?(data: string | Record<string, any>, parsedDetails?: EntryDetails | null): string;
}

/**
 * Registry for managing and retrieving website-specific parsers.
 */
export class ParserRegistry {
	private static parsers = new Map<string, new () => Parser>([['instagram.com', InstagramParser]]);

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
