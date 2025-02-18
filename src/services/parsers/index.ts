import { isInstagramUrl } from '../../utils/url-utils';
import { InstagramParser } from './instagram';
import { LinkEntry } from '../links';

export interface Parser {
	parse(html: string | Record<string, any>): LinkEntry['details'];
	fetchContent?(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }>;
	formatForAI?(data: string | Record<string, any>, parsedDetails?: LinkEntry['details']): string;
}

export class ParserRegistry {
	private static parsers = new Map<string, new () => Parser>([
		['instagram.com', InstagramParser]
	]);

	static getParser(url: string): Parser | null {
		if (!isInstagramUrl(url)) return null;
		return new InstagramParser();
	}
}
