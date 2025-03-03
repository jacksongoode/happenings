import { decode } from 'html-entities';

/**
 * Instagram HTML Extractor
 *
 * This module contains utilities for extracting data from Instagram HTML and JSON responses.
 * It's used by the InstagramParser but is separated to improve modularity and potentially
 * share these utilities with other parsers.
 */
export class InstagramHtmlExtractor {
	/**
	 * Comprehensive HTML entity decoder
	 * Handles multiple levels of encoding (JS escapes, HTML entities, URI encoding)
	 */
	public decodeHtmlEntities(str: string): string {
		if (!str) return '';

		try {
			// Step 1: Handle escaped quotes and slashes first
			let decoded = str.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\//g, '/');

			// Step 2: Handle JavaScript unicode escapes
			decoded = decoded.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));

			// Step 3: Use html-entities library for comprehensive decoding
			decoded = decode(decoded, { level: 'all' });

			// Step 4: Handle URI component encoding if present
			try {
				if (/%[0-9A-F]{2}/i.test(decoded)) {
					decoded = decodeURIComponent(decoded);
				}
			} catch {
				// Ignore decoding errors
			}

			return decoded;
		} catch (e) {
			console.error('Error decoding HTML entities:', e);
			return str; // Return original if decoding fails
		}
	}

	/**
	 * Extract data from HTML content including:
	 * - Accessibility captions
	 * - Post captions
	 * - JSON data from script tags
	 * - OpenGraph metadata
	 */
	public extractDataFromHtml(html: string): {
		accessibilityCaption?: string;
		postCaption?: string;
		jsonData?: Record<string, any> | null;
		ogData?: Record<string, string>;
	} {
		if (!html || typeof html !== 'string') {
			return {};
		}

		const result: {
			accessibilityCaption?: string;
			postCaption?: string;
			jsonData?: Record<string, any> | null;
			ogData?: Record<string, string>;
		} = {};

		// 1. Extract accessibility caption
		const accessibilityCaptionPatterns = [
			/"accessibility_caption":"([^"]+?)"/,
			/'accessibility_caption':'([^']+?)'/,
			/accessibility_caption"?\s*:\s*"([^"]+?)"/,
			/accessibility_caption"?\s*:\s*'([^']+?)'/,
			/accessibility_caption[^:]*:[^"']*["']([^"']+?)["']/,
			// Common Instagram alt text patterns
			/Photo by[^"]+"([^"]+?)"/,
			/Photo shared by[^"]+"([^"]+?)"/,
			/Image may contain:[^"]+"([^"]+?)"/,
			/May be an image of[^"]+"([^"]+?)"/,
			/May be a picture of[^"]+"([^"]+?)"/,
		];

		// Try to find a match with any pattern
		for (const pattern of accessibilityCaptionPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				result.accessibilityCaption = this.decodeHtmlEntities(match[1]);
				break;
			}
		}

		// 2. Extract post caption
		const captionPatterns = [
			// Various meta tags that might contain the caption
			/<meta property="og:description" content="([^"]+?)"/i,
			/<meta name="description" content="([^"]+?)"/i,
			/<meta name="twitter:description" content="([^"]+?)"/i,

			// Look in typical DIV elements
			/<div class="[^"]*caption[^"]*"[^>]*>([^<]+)<\/div>/i,

			// Instagram specific JSON patterns
			/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"([^"]+)"/i,
			/"caption":\s*"([^"]+)"/i,

			// Look for typical share text patterns
			/on Instagram[:\s]+["']([^"']+)["']/i,
			/shared a post[:\s]+["']([^"']+)["']/i,
		];

		for (const pattern of captionPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				result.postCaption = this.decodeHtmlEntities(match[1]);
				break;
			}
		}

		// 3. Extract OpenGraph data
		const ogData: Record<string, string> = {};
		const ogMatches = Array.from(html.matchAll(/<meta property="og:([^"]+)" content="([^"]+)"/g));
		for (const match of ogMatches) {
			ogData[match[1]] = this.decodeHtmlEntities(match[2]);
		}

		if (Object.keys(ogData).length > 0) {
			result.ogData = ogData;
		}

		// 4. Extract structured JSON data
		const jsonPatterns = [
			{ regex: /window\.__additionalDataLoaded\('post',({.+?})\);<\/script>/ },
			{ regex: /window\._sharedData\s*=\s*({.+?});<\/script>/ },
			{ regex: /<script[^>]+id="__NEXT_DATA__"[^>]*>(.+?)<\/script>/ },
			{ regex: /window\.__additionalDataLoaded\s*\(\s*['"]\w+['"],\s*({.+?})\s*\)\s*;<\/script>/ },
			{ regex: /<script[^>]+type="application\/json"[^>]*>(.+?)<\/script>/ },
			{ regex: /<script[^>]+>window\._sharedData\s*=\s*({.+?});<\/script>/ },
			{ regex: /<script[^>]*>var\s+\w+\s*=\s*({.+?"accessibility_caption".+?});<\/script>/ },
		];

		// Look for JSON data from script tags
		for (const pattern of jsonPatterns) {
			const match = html.match(pattern.regex);
			if (match && match[1]) {
				try {
					const jsonData = JSON.parse(this.decodeHtmlEntities(match[1]));
					if (jsonData) {
						result.jsonData = jsonData;
						break;
					}
				} catch (e) {
					// Continue to next pattern on error
					continue;
				}
			}
		}

		// If no specific match was found, look for any JSON in script blocks as a fallback
		if (!result.jsonData) {
			const scriptBlocks = html.match(/<script[^>]*>([\s\S]*?)<\/script>/g) || [];
			for (const script of scriptBlocks) {
				// Look for any JSON objects that might contain the caption
				const jsonMatches = script.match(/{[\s\S]*?}/) || [];
				for (const jsonStr of jsonMatches) {
					try {
						// Try to parse any JSON-like structures
						const json = JSON.parse(jsonStr.replace(/'/g, '"'));
						if (json.accessibility_caption || json.edge_media_to_caption) {
							result.jsonData = json;
							break;
						}
					} catch {
						// Ignore parsing errors
					}
				}

				if (result.jsonData) break;
			}
		}

		return result;
	}

	/**
	 * Extract elements from HTML using a simplified selector approach
	 */
	public extractFromHtml(html: string, selector: string, attribute: string): string | null {
		if (typeof html !== 'string') return null;
		const match = html.match(new RegExp(`<${selector.split('[')[0]}[^>]*${selector.split('[')[1]}[^>]*${attribute}="([^"]*)"`, 'i'));
		return match ? this.decodeHtmlEntities(match[1]) : null;
	}

	/**
	 * Extract all @mentions from text
	 */
	public extractMentions(text: string): string[] {
		if (!text) return [];
		const mentions = text.match(/@(\w+)/g) || [];
		return mentions.map((mention) => mention.trim());
	}

	/**
	 * Extract all #hashtags from text
	 */
	public extractHashtags(text: string): string[] {
		if (!text) return [];
		const hashtags = text.match(/#(\w+)/g) || [];
		return hashtags.map((hashtag) => hashtag.trim());
	}

	/**
	 * Recursively cleans all string values in an object
	 * to properly decode escaped characters and HTML entities
	 */
	public cleanAllTextFields(obj: any): any {
		if (!obj) return obj;

		if (typeof obj === 'string') {
			return this.decodeHtmlEntities(obj);
		}

		if (Array.isArray(obj)) {
			return obj.map((item) => this.cleanAllTextFields(item));
		}

		if (typeof obj === 'object') {
			const result: Record<string, any> = {};
			for (const key in obj) {
				result[key] = this.cleanAllTextFields(obj[key]);
			}
			return result;
		}

		return obj;
	}
}
