import { InstagramParser } from './instagram';
import { LinkEntry } from '../links';

export interface Parser {
	parse(html: string | Record<string, any>): LinkEntry['details'];
}

export class ParserRegistry {
	private static parsers: Record<string, new () => Parser> = {
		'instagram.com': InstagramParser,
	};

	static getParser(url: string): Parser | null {
		try {
			const { hostname } = new URL(url);
			const domain = hostname.replace('www.', '');
			const ParserClass = this.parsers[domain] || null;
			return ParserClass ? new ParserClass() : null;
		} catch {
			return null;
		}
	}
}
