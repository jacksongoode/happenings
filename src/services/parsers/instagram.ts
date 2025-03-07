import { LinkEntry } from '../links';

export class InstagramParser {
	private readonly headers = {
		'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
		Accept: 'text/html,application/json,application/xhtml+xml;q=0.9,image/webp,*/*;q=0.8',
		'Accept-Language': 'en-US,en;q=0.5',
		'Accept-Encoding': 'gzip, deflate, br',
		Connection: 'keep-alive',
		'Cache-Control': 'no-cache',
	};

	private readonly mediaTypes = {
		GraphVideo: 'video',
		GraphImage: 'photo',
		GraphSidecar: 'carousel',
	};

	/**
	 * Fetch Instagram content with mobile-first approach and fallback
	 */
	async fetchContent(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }> {
		console.log(`[Instagram] Fetching content from URL: ${url}`);
		try {
			// Try mobile user agent first
			const mobileResponse = await this.requestWithBackoff(
				url,
				{
					headers: {
						...this.headers,
						'User-Agent':
							'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1',
						'sec-ch-ua-mobile': '?1',
					},
				},
				2,
			);

			console.log(`[Instagram] Mobile fetch status: ${mobileResponse.status}`);

			if (mobileResponse.ok) {
				const html = await mobileResponse.text();
				console.log(`[Instagram] Received HTML (${html.length} chars)`);
				const extractedData = this.extractDataFromHtml(html);
				console.log(
					`[Instagram] Extracted data:`,
					JSON.stringify({
						hasJsonData: !!extractedData.jsonData,
						hasAccessibilityCaption: !!extractedData.accessibilityCaption,
						hasPostCaption: !!extractedData.postCaption,
						hasOgData: !!extractedData.ogData,
					}),
				);

				// Return data in a more consistent format
				if (extractedData.jsonData) {
					console.log(`[Instagram] Using extracted JSON data`);
					// Add extracted HTML data to the JSON data for better results
					if (extractedData.accessibilityCaption || extractedData.postCaption || extractedData.ogData) {
						return {
							content: {
								...extractedData.jsonData,
								direct_accessibility_caption: extractedData.accessibilityCaption,
								post_caption: extractedData.postCaption,
								og_data: extractedData.ogData,
							},
							type: 'json',
						};
					}
					return { content: extractedData.jsonData, type: 'json' };
				}

				if (extractedData.accessibilityCaption || extractedData.postCaption || extractedData.ogData) {
					console.log(`[Instagram] Using extracted HTML data elements`);
					return {
						content: {
							direct_accessibility_caption: extractedData.accessibilityCaption,
							post_caption: extractedData.postCaption,
							og_data: extractedData.ogData,
							extracted_from: 'direct_html_search',
						},
						type: 'json',
					};
				}

				console.log(`[Instagram] Returning raw HTML as no structured data found`);
				return { content: html, type: 'html' };
			}

			// Fallback to desktop user agent
			console.log(`[Instagram] Falling back to desktop user agent`);
			const desktopResponse = await this.requestWithBackoff(url, { headers: this.headers }, 2);
			console.log(`[Instagram] Desktop fetch status: ${desktopResponse.status}`);

			const html = await desktopResponse.text();
			console.log(`[Instagram] Received HTML (${html.length} chars)`);
			const extractedData = this.extractDataFromHtml(html);

			console.log(
				`[Instagram] Extracted data (desktop):`,
				JSON.stringify({
					hasJsonData: !!extractedData.jsonData,
					hasAccessibilityCaption: !!extractedData.accessibilityCaption,
					hasPostCaption: !!extractedData.postCaption,
					hasOgData: !!extractedData.ogData,
				}),
			);

			// Return data in a more consistent format
			if (extractedData.jsonData) {
				console.log(`[Instagram] Using extracted JSON data (desktop)`);
				// Add extracted HTML data to the JSON data for better results
				if (extractedData.accessibilityCaption || extractedData.postCaption || extractedData.ogData) {
					return {
						content: {
							...extractedData.jsonData,
							direct_accessibility_caption: extractedData.accessibilityCaption,
							post_caption: extractedData.postCaption,
							og_data: extractedData.ogData,
						},
						type: 'json',
					};
				}
				return { content: extractedData.jsonData, type: 'json' };
			}

			if (extractedData.accessibilityCaption || extractedData.postCaption || extractedData.ogData) {
				console.log(`[Instagram] Using extracted HTML data elements (desktop)`);
				return {
					content: {
						direct_accessibility_caption: extractedData.accessibilityCaption,
						post_caption: extractedData.postCaption,
						og_data: extractedData.ogData,
						extracted_from: 'direct_html_search_fallback',
					},
					type: 'json',
				};
			}

			console.log(`[Instagram] Returning raw HTML as no structured data found (desktop)`);
			return { content: html, type: 'html' };
		} catch (error) {
			console.error('Instagram fetch failed:', error);
			throw error || new Error('Failed to fetch Instagram content');
		}
	}

	/**
	 * Extract all relevant data from HTML in one pass
	 */
	private extractDataFromHtml(html: string): {
		accessibilityCaption?: string;
		postCaption?: string;
		jsonData?: Record<string, any> | null;
		ogData?: Record<string, string>;
	} {
		if (!html || typeof html !== 'string') {
			console.log(`[Instagram] No HTML to extract from`);
			return {};
		}

		// Extract JSON data from script tags
		const jsonData = this.extractJsonData(html);
		console.log(`[Instagram] JSON data extracted: ${jsonData ? 'yes' : 'no'}`);

		// Extract accessibility caption
		const accessibilityCaption = this.extractAccessibilityCaption(html, jsonData);
		console.log(`[Instagram] Accessibility caption: ${accessibilityCaption ? `"${accessibilityCaption.substring(0, 50)}..."` : 'none'}`);

		// Extract post caption
		const postCaption = this.extractPostCaption(html);
		console.log(`[Instagram] Post caption: ${postCaption ? `"${postCaption.substring(0, 50)}..."` : 'none'}`);

		// Extract OpenGraph data
		const ogData = this.extractOpenGraphData(html);
		console.log(`[Instagram] OG data: ${ogData ? `${Object.keys(ogData).join(', ')}` : 'none'}`);

		return {
			jsonData,
			accessibilityCaption,
			postCaption,
			ogData,
		};
	}

	/**
	 * Request with exponential backoff retry
	 */
	private async requestWithBackoff(url: string, options: RequestInit, retries = 3): Promise<Response> {
		let lastError;
		let delay = 1000;

		for (let attempt = 0; attempt < retries; attempt++) {
			try {
				console.log(`[Instagram] Request attempt ${attempt + 1}/${retries}`);
				return await fetch(url, options);
			} catch (error) {
				lastError = error;
				console.log(`[Instagram] Request failed, retrying in ${delay}ms`);
				await new Promise((resolve) => setTimeout(resolve, delay));
				delay *= 2; // Exponential backoff
			}
		}

		throw lastError;
	}

	/**
	 * Extract JSON data from script tags and image elements
	 */
	private extractJsonData(html: string): Record<string, any> | null {
		const jsonPatterns = [
			// More specific pattern for JSON content in script tags (before general script content)
			/<script[^>]+type="application\/json"[^>]*>(.+?)<\/script>/,
			/<script[^>]+type="application\/ld\+json"[^>]*>(.+?)<\/script>/,

			// Image pattern for data attributes that might contain JSON
			/<img[^>]+data-json="([^"]+)"/,
			/<img[^>]+data-config="([^"]+)"/,
			/<img[^>]+data-encoded-json="([^"]+)"/,

			// Fallback to any script content as last resort
			/<script[^>]*>(.+?)<\/script>/,
		];

		// First try the specific patterns
		for (const pattern of jsonPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				try {
					const jsonData = JSON.parse(this.decodeHtmlEntities(match[1]));
					console.log(`[Instagram] Found JSON data using pattern: ${pattern}`);
					return jsonData;
				} catch (e) {
					console.log(`[Instagram] Failed to parse JSON using pattern: ${pattern}`);
					// Continue to next pattern on error
				}
			}
		}

		// If no JSON found, try to extract from img elements more aggressively
		console.log(`[Instagram] No JSON found in standard locations, searching img elements...`);

		// Extract all img tags
		const imgMatches = html.match(/<img[^>]*>/g);
		if (imgMatches) {
			for (const imgTag of imgMatches) {
				// Look for any data-* attributes
				const dataAttributeMatch = imgTag.match(/data-([^=]+)="([^"]+)"/);
				if (dataAttributeMatch && dataAttributeMatch[2]) {
					try {
						const jsonData = JSON.parse(this.decodeHtmlEntities(dataAttributeMatch[2]));
						console.log(`[Instagram] Found JSON in img data-${dataAttributeMatch[1]} attribute`);
						return jsonData;
					} catch {}
				}

				// Try the alt attribute which may contain structured data
				const altMatch = imgTag.match(/alt="([^"]+)"/);
				if (altMatch && altMatch[1] && altMatch[1].includes('{')) {
					try {
						// Extract JSON-like structure from alt text
						const possibleJson = altMatch[1].match(/\{.+\}/);
						if (possibleJson) {
							const jsonData = JSON.parse(this.decodeHtmlEntities(possibleJson[0]));
							console.log(`[Instagram] Found JSON in img alt attribute`);
							return jsonData;
						}
					} catch {}
				}
			}
		}

		console.log(`[Instagram] No JSON data found in HTML`);
		return null;
	}

	/**
	 * Extract accessibility caption
	 */
	private extractAccessibilityCaption(html: string, jsonData?: Record<string, any> | null): string | undefined {
		// From JSON data if available
		if (jsonData) {
			const caption = this.findInObject(jsonData, 'accessibility_caption');
			if (caption) {
				console.log(`[Instagram] Found accessibility caption in JSON data`);
				return this.decodeHtmlEntities(caption);
			}
		}

		// Common patterns for extracting accessibility captions
		const patterns = [
			/"accessibility_caption":"((?:\\"|[^"])*)"/,
			/May be an image of (.*?)(?="[,}]|$)/,
			/Image may contain: (.*?)(?="[,}]|$)/,
			/<img[^>]*alt=["']([^"']{30,}?)["'][^>]*>/,
		];

		for (const pattern of patterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				console.log(`[Instagram] Found accessibility caption using pattern: ${pattern}`);
				return this.decodeHtmlEntities(match[1]);
			}
		}

		console.log(`[Instagram] No accessibility caption found`);
		return undefined;
	}

	/**
	 * Extract post caption
	 */
	private extractPostCaption(html: string): string | undefined {
		const patterns = [
			/<meta property="og:description" content="([^"]+?)"/i,
			/<meta name="description" content="([^"]+?)"/i,
			/<meta name="twitter:description" content="([^"]+?)"/i,
			/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"([^"]+)"/i,
			/"caption":\s*"([^"]+)"/i,
		];

		for (const pattern of patterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				console.log(`[Instagram] Found post caption using pattern: ${pattern}`);
				return this.decodeHtmlEntities(match[1]);
			}
		}

		console.log(`[Instagram] No post caption found`);
		return undefined;
	}

	/**
	 * Extract OpenGraph data
	 */
	private extractOpenGraphData(html: string): Record<string, string> | undefined {
		const ogData: Record<string, string> = {};
		const matches = Array.from(html.matchAll(/<meta\s+property="og:([^"]+)"\s+content="([^"]*)"/gi));

		for (const match of matches) {
			ogData[match[1]] = this.decodeHtmlEntities(match[2]);
		}

		if (Object.keys(ogData).length > 0) {
			console.log(`[Instagram] Found OG data with keys: ${Object.keys(ogData).join(', ')}`);
			return ogData;
		}

		console.log(`[Instagram] No OG data found`);
		return undefined;
	}

	/**
	 * Decode HTML entities and escape sequences
	 */
	private decodeHtmlEntities(str: string): string {
		if (!str) return '';

		try {
			// Handle common JavaScript escapes
			let decoded = str.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\//g, '/').replace(/\\n/g, '\n').replace(/\\t/g, '\t');

			// Handle JavaScript unicode escapes
			decoded = decoded.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

			// Try URI component decoding
			try {
				if (decoded.includes('%')) {
					decoded = decodeURIComponent(decoded);
				}
			} catch {
				// Ignore errors
			}

			return decoded;
		} catch {
			return str;
		}
	}

	/**
	 * Recursively find a value in an object
	 */
	private findInObject(obj: any, key: string): string | null {
		if (!obj) return null;

		// Direct match
		if (obj[key] && typeof obj[key] === 'string') {
			return obj[key];
		}

		// Array search
		if (Array.isArray(obj)) {
			for (const item of obj) {
				const result = this.findInObject(item, key);
				if (result) return result;
			}
			return null;
		}

		// Object search
		if (typeof obj === 'object') {
			for (const prop in obj) {
				// Check property name contains key
				if (prop.includes(key) && typeof obj[prop] === 'string') {
					return obj[prop];
				}

				// Recursively check nested objects
				if (obj[prop] && typeof obj[prop] === 'object') {
					const result = this.findInObject(obj[prop], key);
					if (result) return result;
				}
			}
		}

		return null;
	}

	/**
	 * Extract hashtags from text
	 */
	private extractHashtags(text: string): string[] {
		if (!text) return [];
		const hashtags = text.match(/#(\w+)/g) || [];
		return hashtags.map((tag) => tag.trim());
	}

	/**
	 * Extract mentions from text
	 */
	private extractMentions(text: string): string[] {
		if (!text) return [];
		const mentions = text.match(/@(\w+)/g) || [];
		return mentions.map((mention) => mention.trim());
	}

	/**
	 * Extract the best available image URL from data
	 */
	private extractImageUrl(data: any): string | undefined {
		if (!data) {
			console.log(`[Instagram] No data to extract image URL from`);
			return undefined;
		}

		// Check direct properties first
		if (typeof data === 'object') {
			// Direct image property
			if (data.image) {
				console.log(`[Instagram] Found image URL in direct 'image' property`);
				return data.image;
			}

			// OG data image
			if (data.og_data?.image) {
				console.log(`[Instagram] Found image URL in og_data.image`);
				return data.og_data.image;
			}

			// Display URL
			if (data.display_url) {
				console.log(`[Instagram] Found image URL in display_url`);
				return data.display_url;
			}

			// Media array
			if (data.media?.[0]?.url) {
				console.log(`[Instagram] Found image URL in media[0].url`);
				return data.media[0].url;
			}

			// Image versions
			if (data.image_versions2?.candidates?.[0]?.url) {
				console.log(`[Instagram] Found image URL in image_versions2.candidates[0].url`);
				return data.image_versions2.candidates[0].url;
			}

			// Nested graphql data
			if (data.graphql?.shortcode_media?.display_url) {
				console.log(`[Instagram] Found image URL in graphql.shortcode_media.display_url`);
				return data.graphql.shortcode_media.display_url;
			}
		}

		// For HTML string, try to extract with regex
		if (typeof data === 'string') {
			const imageMatch = data.match(/https:\/\/scontent[^"'\s]+/);
			if (imageMatch) {
				console.log(`[Instagram] Found image URL using regex in HTML`);
				return imageMatch[0];
			}
		}

		console.log(`[Instagram] No image URL found`);
		return undefined;
	}

	/**
	 * Parse Instagram content for the AI service
	 */
	async parseURL(url: string): Promise<LinkEntry['details']> {
		console.log(`[Instagram] Parsing URL: ${url}`);
		try {
			const { content, type } = await this.fetchContent(url);
			console.log(`[Instagram] Content fetched, type: ${type}`);
			// Don't convert objects to JSON strings and back
			return type === 'json' ? this.parseJson(content as Record<string, any>) : this.parseHtml(content as string);
		} catch (e) {
			console.error('Error parsing Instagram URL:', e);
			return {
				title: 'Instagram Post',
				description: 'Could not load details',
				error: e instanceof Error ? e.message : String(e),
				// Add required properties for LinkEntry['details']
				date: '',
				time: '',
				location: '',
				organizer: '',
				price: '',
			};
		}
	}

	/**
	 * Parse JSON data specifically
	 */
	private parseJson(data: Record<string, any>): LinkEntry['details'] {
		console.log(`[Instagram] Parsing JSON data`);

		// Direct field access first for known fields
		const caption =
			data.post_caption ||
			data.direct_accessibility_caption ||
			this.findInObject(data, 'caption') ||
			data.edge_media_to_caption?.edges?.[0]?.node?.text ||
			'';

		console.log(`[Instagram] JSON caption: ${caption ? caption.substring(0, 50) + '...' : 'none'}`);

		const accessibilityCaption = data.direct_accessibility_caption || this.findInObject(data, 'accessibility_caption') || '';
		console.log(`[Instagram] JSON accessibility caption: ${accessibilityCaption ? accessibilityCaption.substring(0, 50) + '...' : 'none'}`);

		// Extract image from OG data or direct fields
		let imageUrl: string | undefined;
		if (data.og_data?.image) {
			imageUrl = data.og_data.image;
			console.log(`[Instagram] Found image URL in og_data.image: ${imageUrl}`);
		} else {
			imageUrl = this.extractImageUrl(data);
		}

		const username = data.og_data?.site_name || this.findInObject(data, 'username') || data.owner?.username || data.user?.username || '';
		console.log(`[Instagram] JSON username: ${username || 'none'}`);

		return {
			title: 'Instagram Post',
			description: caption || accessibilityCaption || '',
			accessibility_caption: accessibilityCaption,
			image: imageUrl,
			hashtags: this.extractHashtags(caption),
			mentions: this.extractMentions(caption),
			user: username ? { username } : undefined,
			// Add required properties for LinkEntry['details']
			date: '',
			time: '',
			location: '',
			organizer: '',
			price: '',
		};
	}

	/**
	 * Parse HTML content specifically
	 */
	private parseHtml(html: string): LinkEntry['details'] {
		console.log(`[Instagram] Parsing HTML content`);
		const extracted = this.extractDataFromHtml(html);

		return {
			title: 'Instagram Post',
			description: extracted.postCaption || extracted.accessibilityCaption || '',
			accessibility_caption: extracted.accessibilityCaption || '',
			image: extracted.ogData?.image,
			hashtags: this.extractHashtags(extracted.postCaption || ''),
			mentions: this.extractMentions(extracted.postCaption || ''),
			// Add required properties for LinkEntry['details']
			date: '',
			time: '',
			location: '',
			organizer: '',
			price: '',
		};
	}

	/**
	 * Legacy parse method that accepts string or object
	 */
	parse(content: string): LinkEntry['details'] {
		console.log(`[Instagram] Using legacy parse method`);
		// Try to parse as JSON if string
		if (typeof content === 'string') {
			try {
				const data = JSON.parse(content);
				console.log(`[Instagram] Successfully parsed content as JSON`);
				return this.parseJson(data);
			} catch (e) {
				console.log(`[Instagram] Content is not JSON, treating as HTML`);
				return this.parseHtml(content);
			}
		}

		// If we somehow got here with an object, convert and parse
		return this.parseJson(JSON.parse(JSON.stringify(content)));
	}

	/**
	 * Format data for AI processing
	 */
	formatForAI(data: string | Record<string, any>): string {
		console.log(`[Instagram] Formatting data for AI`);
		try {
			// Parse the data - but don't convert objects back and forth unnecessarily
			const parsedData = typeof data === 'string' ? (data.startsWith('{') ? JSON.parse(data) : this.extractDataFromHtml(data)) : data;

			console.log(`[Instagram] Parsed data for AI formatting`);

			// Direct field access first for known fields
			const caption =
				parsedData.post_caption ||
				parsedData.direct_accessibility_caption ||
				this.findInObject(parsedData, 'caption') ||
				parsedData.edge_media_to_caption?.edges?.[0]?.node?.text ||
				'';

			console.log(`[Instagram] AI format caption: ${caption ? caption.substring(0, 50) + '...' : 'empty'}`);

			const accessibilityCaption = parsedData.direct_accessibility_caption || this.findInObject(parsedData, 'accessibility_caption') || '';
			console.log(
				`[Instagram] AI format accessibility caption: ${accessibilityCaption ? accessibilityCaption.substring(0, 50) + '...' : 'empty'}`,
			);

			// Extract image from OG data or direct fields
			let imageUrl: string | undefined;
			if (parsedData.og_data?.image) {
				imageUrl = parsedData.og_data.image;
				console.log(`[Instagram] Found image URL in og_data.image for AI: ${imageUrl}`);
			} else {
				imageUrl = this.extractImageUrl(parsedData);
			}

			// Build simplified output
			const output = {
				_type: 'instagram',
				caption,
				accessibility_caption: accessibilityCaption,
				image: imageUrl,
				hashtags: this.extractHashtags(caption),
				mentions: this.extractMentions(caption),
			};

			console.log(
				`[Instagram] Final AI output prepared with caption: ${caption ? 'yes' : 'no'}, accessibility: ${accessibilityCaption ? 'yes' : 'no'}, image: ${imageUrl ? 'yes' : 'no'}`,
			);
			return JSON.stringify(output, null, 2);
		} catch (e) {
			console.error(`[Instagram] Error formatting for AI:`, e);
			return JSON.stringify({ _type: 'instagram', error: String(e) });
		}
	}
}
