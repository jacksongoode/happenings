import type { EntryDetails } from "../../../common/types";
import {
	isEventbriteUrl,
	isInstagramUrl,
	isLumaUrl,
	isPeatixUrl,
	isRaUrl,
} from "../../../common/utils/url";
import { EventbriteParser } from "./eventbrite";
import { InstagramParser } from "./instagram";
import { LumaParser } from "./luma";
import { PeatixParser } from "./peatix";
import { RaParser } from "./ra";

export interface Parser {
	/**
	 * Optional custom content fetch for this parser (special headers or multi-step requests).
	 */
	fetchContent?(
		url: string,
		relayApiKey?: string,
	): Promise<{ content: string | Record<string, any> }>;

	/**
	 * Parse already-fetched content. Parsers discriminate on `typeof content`
	 * internally when the shape matters.
	 */
	parseContent(
		content: string | Record<string, any>,
		url?: string,
	): EntryDetails | null;
}

export const ParserRegistry = {
	getParser(url: string): Parser | null {
		if (isInstagramUrl(url)) return new InstagramParser();
		if (isPeatixUrl(url)) return new PeatixParser();
		if (isRaUrl(url)) return new RaParser();
		if (isEventbriteUrl(url)) return new EventbriteParser();
		if (isLumaUrl(url)) return new LumaParser();
		return null;
	},
};
