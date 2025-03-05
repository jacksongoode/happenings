import { decodeHTML, decodeXML } from 'entities';

/**
 * Instagram HTML Extractor
 *
 * This module contains utilities for extracting data from Instagram HTML and JSON responses.
 * It's used by the InstagramParser but is separated to improve modularity and potentially
 * share these utilities with other parsers.
 */

// Common regex patterns used throughout the extractor
const PATTERNS = {
	// JSON extraction patterns
	JSON_IN_SCRIPT: /<script[^>]*>([{\s\S]*?})<\/script>/g,
	JSON_DATA_LOAD: /(?:window\.__additionalDataLoaded|window\._sharedData|\bdata\s*=)\s*(?:'|")(?:[^'"]*)(?:'|"),\s*({[\s\S]*?})(?=\s*;?\s*(?:<\/script>|$))/g,
	
	// HTML element patterns
	IMG_ALT_TEXT: /<img[^>]*alt=["']([^"']+)["'][^>]*>/,
	META_OG_TAGS: /<meta property="og:([^"]+)" content="([^"]+)"/g,
	
	// Caption patterns
	META_DESCRIPTION: /<meta property="og:description" content="([^"]+?)"/i,
	META_NAME_DESCRIPTION: /<meta name="description" content="([^"]+?)"/i,
	META_TWITTER_DESCRIPTION: /<meta name="twitter:description" content="([^"]+?)"/i,
	DIV_CAPTION: /<div class="[^"]*caption[^"]*"[^>]*>([^<]+)<\/div>/i,
	JSON_CAPTION_1: /"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"([^"]+)"/i,
	JSON_CAPTION_2: /"caption":\s*"([^"]+)"/i,
	INSTAGRAM_SHARE_1: /on Instagram[:\s]+["']([^"']+)["']/i,
	INSTAGRAM_SHARE_2: /shared a post[:\s]+["']([^"']+)["']/i,
	
	// Accessibility caption patterns
	ACCESSIBILITY_CAPTION_JSON_1: /"accessibility_caption":"((?:\\"|[^"])*)"/,
	ACCESSIBILITY_CAPTION_JSON_2: /'accessibility_caption':'((?:\\'|[^'])*)'/,
	ACCESSIBILITY_CAPTION_JSON_3: /accessibility_caption"?\s*:\s*"((?:\\"|[^"])*)"/,
	ACCESSIBILITY_CAPTION_JSON_4: /accessibility_caption"?\s*:\s*'((?:\\'|[^'])*)'/,
	ACCESSIBILITY_CAPTION_JSON_5: /accessibility_caption[^:]*:[^"']*["']((?:\\"|\\\'|[^"'])*)["']/,
	
	// Instagram edge-specific patterns
	EDGE_ACCESSIBILITY_CAPTION: /"edge_media_to_accessibility_caption"[^{]*{[^}]*"text"\s*:\s*"([^"]+)"/,
	EDGE_FALLBACK_CAPTION: /"edge_media_to_caption"[^{]*{[^}]*"text"\s*:\s*"([^"]+)"/,
	
	// Common Instagram alt text patterns
	PHOTO_BY: /Photo by[^"]+"([^"]+?)"/,
	PHOTO_SHARED_BY: /Photo shared by[^"]+"([^"]+?)"/,
	IMAGE_MAY_CONTAIN: /Image may contain:[^"]+"([^"]+?)"/,
	MAY_BE_IMAGE_OF: /May be an image of[^"]+"([^"]+?)"/,
	MAY_BE_PICTURE_OF: /May be a picture of[^"]+"([^"]+?)"/,
	
	// Script JSON patterns
	ADDITIONAL_DATA_LOADED: /window\.__additionalDataLoaded\('post',({.+?})\);<\/script>/,
	SHARED_DATA: /window\._sharedData\s*=\s*({.+?});<\/script>/,
	NEXT_DATA: /<script[^>]+id="__NEXT_DATA__"[^>]*>(.+?)<\/script>/,
	ADDITIONAL_DATA_LOADED_2: /window\.__additionalDataLoaded\s*\(\s*['"]\w+['"],\s*({.+?})\s*\)\s*;<\/script>/,
	JSON_TYPE: /<script[^>]+type="application\/json"[^>]*>(.+?)<\/script>/,
	SHARED_DATA_2: /<script[^>]+>window\._sharedData\s*=\s*({.+?});<\/script>/,
	ACCESSIBILITY_CAPTION: /<script[^>]*>var\s+\w+\s*=\s*({.+?"accessibility_caption".+?});<\/script>/,
	
	// Extraction patterns
	HASHTAGS: /#(\w+)/g,
	MENTIONS: /@(\w+)/g,
	
	// Long alt text pattern
	LONG_ALT_TEXT: /<img[^>]*alt=["']([^"']{30,}?)["'][^>]*>/g
};

export class InstagramHtmlExtractor {
	/**
	 * Decode HTML entities and other encoded characters in a string
	 * Leverages the entities library for robust HTML entity decoding
	 */
	public decodeHtmlEntities(str: string): string {
		if (!str) return '';

		try {
			// Handle JavaScript escapes first
			let decoded = str
				.replace(/\\"/g, '"')
				.replace(/\\'/g, "'")
				.replace(/\\\//g, '/')
				.replace(/\\n/g, '\n')
				.replace(/\\r/g, '\r')
				.replace(/\\t/g, '\t');
			
			// Handle JavaScript unicode escapes
			decoded = decoded.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => 
				String.fromCodePoint(parseInt(hex, 16))
			);
			
			// Use the entities library for robust HTML entity decoding
			decoded = decodeHTML(decoded);
			decoded = decodeXML(decoded);
			
			// Handle URI component encoding if present
			if (/%[0-9A-F]{2}/i.test(decoded)) {
				try {
					decoded = decodeURIComponent(decoded);
				} catch {
					// Ignore decoding errors
				}
			}

			return decoded;
		} catch (e) {
			console.error('Error decoding HTML entities:', e);
			return str; // Return original if decoding fails
		}
	}

	/**
	 * Extract data from HTML content (main entry point)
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

		// Extract JSON data from script tags
		result.jsonData = this.extractJsonData(html);
		
		// Extract accessibility caption
		result.accessibilityCaption = this.extractAccessibilityCaption(html, result.jsonData);
		
		// Extract post caption
		result.postCaption = this.extractPostCaption(html);
		
		// Extract OpenGraph data
		result.ogData = this.extractOpenGraphData(html);

		return result;
	}

	/**
	 * Extract JSON data from script tags
	 */
	private extractJsonData(html: string): Record<string, any> | null {
		// First try the most common known script tag patterns
		const jsonPatterns = [
			PATTERNS.ADDITIONAL_DATA_LOADED,
			PATTERNS.SHARED_DATA,
			PATTERNS.NEXT_DATA,
			PATTERNS.ADDITIONAL_DATA_LOADED_2,
			PATTERNS.JSON_TYPE,
			PATTERNS.SHARED_DATA_2,
			PATTERNS.ACCESSIBILITY_CAPTION,
		];

		for (const pattern of jsonPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				try {
					const jsonData = JSON.parse(this.decodeHtmlEntities(match[1]));
					if (jsonData) {
						return jsonData;
					}
				} catch {
					// Continue to next pattern on error
					continue;
				}
			}
		}

		// If no specific match was found, look for any JSON in script blocks as a fallback
		const scriptBlocks = html.match(/<script[^>]*>([\s\S]*?)<\/script>/g) || [];
		for (const script of scriptBlocks) {
			// Look for any JSON objects that might contain useful data
			const jsonMatches = script.match(/{[\s\S]*?}/) || [];
			for (const jsonStr of jsonMatches) {
				try {
					const json = JSON.parse(jsonStr.replace(/'/g, '"'));
					if (json.accessibility_caption || json.edge_media_to_caption) {
						return json;
					}
				} catch {
					// Ignore parsing errors
				}
			}
		}

		return null;
	}

	/**
	 * Extract accessibility caption from HTML content
	 */
	private extractAccessibilityCaption(html: string, jsonData?: Record<string, any> | null): string | undefined {
		// First try to find accessibility caption in JSON data if available
		if (jsonData) {
			const caption = this.findValueInObject(jsonData, 'accessibility_caption');
			if (caption) {
				return this.decodeHtmlEntities(caption);
			}
		}

		// Check for direct accessibility caption in HTML
		const imgAltMatches = html.match(PATTERNS.IMG_ALT_TEXT);
		if (imgAltMatches && imgAltMatches[1]) {
			return this.decodeHtmlEntities(imgAltMatches[1]);
		}

		// Define validation function for accessibility captions
		const isValidAccessibilityCaption = (caption: string): boolean => {
			if (!caption || caption.length < 15) return false; // Too short to be meaningful
			
			// Check if it contains common phrases found in Instagram accessibility captions
			const validPhrases = [
				'Photo by', 'Image may contain', 'May be an image of', 
				'May be a picture of', 'Photo shared by', 'May contain',
				'people', 'person', 'text', 'indoor', 'outdoor'
			];
			
			// Check if any of these phrases are in the caption
			const hasValidPhrase = validPhrases.some(phrase => 
				caption.toLowerCase().includes(phrase.toLowerCase())
			);
			
			// Reject obvious non-captions like API texts or code references
			const invalidTexts = [
				'custom_en_', 'activation_', 'upsell_', 'header_text',
				'function', 'undefined', 'null', '{', '}'
			];
			
			const hasInvalidText = invalidTexts.some(text => 
				caption.toLowerCase().includes(text.toLowerCase())
			);
			
			return hasValidPhrase && !hasInvalidText;
		};
		
		// Try high-priority patterns first
		const highPriorityPatterns = [
			/Photo by [^"]+ on [^".]+\. (.*?)(?="[,}]|$)/,
			/May be an image of (.*?)(?="[,}]|$)/,
			/Image may contain: (.*?)(?="[,}]|$)/,
			/"accessibility_caption":"(.*?)(?="[,}]|$)/,
			/"accessibility_caption":"May be (.*?)(?="[,}]|$)/,
			/"accessibility_caption":"Image may contain (.*?)(?="[,}]|$)/,
			/"accessibility_caption":"([\s\S]*?)(?="[,}]|$)/
		];
		
		for (const pattern of highPriorityPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				const rawMatch = match[0]; // Full match
				const decodedMatch = this.decodeHtmlEntities(rawMatch);
				
				// Check if we need to extend the match by looking for continuing text
				if (rawMatch.endsWith('\\') || !rawMatch.endsWith('.')) {
					const matchIndex = match.index || 0;
					const endPos = Math.min(html.length, matchIndex + match[0].length + 100);
					const afterContext = html.substring(matchIndex + match[0].length, endPos);
					
					// Look for continuation in the after context
					const continuationMatch = afterContext.match(/^([^"]*?)(?="[,}]|$)/);
					if (continuationMatch && continuationMatch[1]) {
						// Combine the original match with the continuation
						return this.decodeHtmlEntities(rawMatch + continuationMatch[1]);
					}
				}
				
				return decodedMatch;
			}
		}
		
		// Try all accessibility caption patterns
		const accessibilityCaptionPatterns = [
			PATTERNS.ACCESSIBILITY_CAPTION_JSON_1,
			PATTERNS.ACCESSIBILITY_CAPTION_JSON_2,
			PATTERNS.ACCESSIBILITY_CAPTION_JSON_3,
			PATTERNS.ACCESSIBILITY_CAPTION_JSON_4,
			PATTERNS.ACCESSIBILITY_CAPTION_JSON_5,
			PATTERNS.EDGE_ACCESSIBILITY_CAPTION,
			PATTERNS.EDGE_FALLBACK_CAPTION,
			PATTERNS.PHOTO_BY,
			PATTERNS.PHOTO_SHARED_BY,
			PATTERNS.IMAGE_MAY_CONTAIN,
			PATTERNS.MAY_BE_IMAGE_OF,
			PATTERNS.MAY_BE_PICTURE_OF,
		];

		const validMatches = [];
		
		for (const pattern of accessibilityCaptionPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				const decodedMatch = this.decodeHtmlEntities(match[1]);
				
				// If it looks like a valid caption, add it to candidates
				if (isValidAccessibilityCaption(decodedMatch)) {
					validMatches.push({
						decodedMatch,
						score: decodedMatch.length // Prefer longer captions
					});
				}
			}
		}
		
		// Sort matches by score (length) and pick the best one
		if (validMatches.length > 0) {
			validMatches.sort((a, b) => b.score - a.score);
			return validMatches[0].decodedMatch;
		}
		
		// Last resort: search for any img tag with a long alt attribute
		const imgMatches = Array.from(html.matchAll(PATTERNS.LONG_ALT_TEXT));
		for (const match of imgMatches) {
			if (match && match[1]) {
				const altText = this.decodeHtmlEntities(match[1]);
				if (isValidAccessibilityCaption(altText)) {
					return altText;
				}
			}
		}
		
		return undefined;
	}

	/**
	 * Extract post caption from HTML content
	 */
	private extractPostCaption(html: string): string | undefined {
		const captionPatterns = [
			PATTERNS.META_DESCRIPTION,
			PATTERNS.META_NAME_DESCRIPTION,
			PATTERNS.META_TWITTER_DESCRIPTION,
			PATTERNS.DIV_CAPTION,
			PATTERNS.JSON_CAPTION_1,
			PATTERNS.JSON_CAPTION_2,
			PATTERNS.INSTAGRAM_SHARE_1,
			PATTERNS.INSTAGRAM_SHARE_2,
		];

		for (const pattern of captionPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				return this.decodeHtmlEntities(match[1]);
			}
		}
		
		return undefined;
	}

	/**
	 * Extract OpenGraph data from HTML content
	 */
	private extractOpenGraphData(html: string): Record<string, string> | undefined {
		const ogData: Record<string, string> = {};
		const ogMatches = Array.from(html.matchAll(PATTERNS.META_OG_TAGS));
		
		for (const match of ogMatches) {
			ogData[match[1]] = this.decodeHtmlEntities(match[2]);
		}

		return Object.keys(ogData).length > 0 ? ogData : undefined;
	}

	/**
	 * Extract elements from HTML using a simplified selector approach
	 */
	public extractFromHtml(html: string, selector: string, attribute: string): string | null {
		if (typeof html !== 'string') return null;
		
		const selectorTag = selector.split('[')[0];
		const selectorAttr = selector.includes('[') ? selector.split('[')[1] : '';
		
		const pattern = new RegExp(`<${selectorTag}[^>]*${selectorAttr}[^>]*${attribute}="([^"]*)"`, 'i');
		const match = html.match(pattern);
		
		return match ? this.decodeHtmlEntities(match[1]) : null;
	}

	/**
	 * Extract all @mentions from text
	 */
	public extractMentions(text: string): string[] {
		if (!text) return [];
		const mentions = text.match(PATTERNS.MENTIONS) || [];
		return mentions.map((mention) => mention.trim());
	}

	/**
	 * Extract all #hashtags from text
	 */
	public extractHashtags(text: string): string[] {
		if (!text) return [];
		const hashtags = text.match(PATTERNS.HASHTAGS) || [];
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

	/**
	 * Recursively find a specific property in a complex object
	 */
	private findValueInObject(obj: any, key: string): string | null {
		if (!obj) return null;
		
		// Direct match
		if (obj[key] && typeof obj[key] === 'string') {
			return obj[key];
		}
		
		// Handle arrays
		if (Array.isArray(obj)) {
			for (const item of obj) {
				const result = this.findValueInObject(item, key);
				if (result) return result;
			}
			return null;
		}
		
		// Handle objects
		if (typeof obj === 'object') {
			// Check for properties that include the key name
			for (const prop in obj) {
				// Check if property name contains our key as a substring
				if (prop.includes(key) && typeof obj[prop] === 'string') {
					return obj[prop];
				}
				
				// Recursively check nested objects
				if (obj[prop] !== null && typeof obj[prop] === 'object') {
					const result = this.findValueInObject(obj[prop], key);
					if (result) return result;
				}
			}
		}
		
		return null;
	}
}

