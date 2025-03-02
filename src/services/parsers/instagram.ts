import { LinkEntry } from '../links';
import { decode } from 'html-entities';

export class InstagramParser {
	private readonly headers = {
		'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
		Accept: 'text/html,application/json,application/xhtml+xml;q=0.9,image/webp,*/*;q=0.8',
		'Accept-Language': 'en-US,en;q=0.5',
		'Accept-Encoding': 'gzip, deflate, br',
		Connection: 'keep-alive',
		Pragma: 'no-cache',
		'Cache-Control': 'no-cache',
	};

	// Media type mappings like in outgram
	private readonly mediaTypes = {
		GraphVideo: 'video',
		GraphImage: 'photo',
		GraphSidecar: 'carousel',
	};

	async fetchContent(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }> {
		try {
			return await this.fetchAndExtractFromHTML(url);
		} catch (error) {
			console.error('Instagram fetch failed:', error);
			throw error || new Error('Failed to fetch Instagram content');
		}
	}

	private async fetchAndExtractFromHTML(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }> {
		try {
			// Try mobile first (often more reliable for JSON data)
			const mobileUserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1';

			const response = await this.requestWithBackoff(url, {
				headers: {
					...this.headers,
					'User-Agent': mobileUserAgent,
					'Referer': 'https://www.instagram.com/',
					'sec-ch-ua-mobile': '?1',
				}
			}, 2);

			if (!response.ok) {
				throw new Error(`Request failed with status ${response.status}`);
			}

			const html = await response.text();

			// First check for accessibility caption directly in the HTML
			const directAccessibilityCaption = this.extractAccessibilityCaptionDirectly(html);

			// Extract OpenGraph data for better description
			const ogData: Record<string, string> = {};
			const ogMatches = Array.from(html.matchAll(/<meta property="og:([^"]+)" content="([^"]+)"/g));
			for (const match of ogMatches) {
				ogData[match[1]] = this.decodeHtmlEntities(match[2]);
			}

			// Check for real post description/caption
			const postCaption = this.extractPostCaptionFromHtml(html);

			// If we found an accessibility caption directly, wrap it in JSON with any other extracted data
			if (directAccessibilityCaption || Object.keys(ogData).length > 0 || postCaption) {
				return {
					content: {
						direct_accessibility_caption: directAccessibilityCaption,
						og_data: Object.keys(ogData).length > 0 ? ogData : undefined,
						post_caption: postCaption,
						extracted_from: 'direct_html_search'
					},
					type: 'json'
				};
			}

			const jsonData = this.extractJsonFromHtml(html);

			return jsonData
				? { content: jsonData, type: 'json' }
				: { content: html, type: 'html' };
		} catch {
			// Fall back to desktop user agent
			const response = await this.requestWithBackoff(url, {
				headers: {
					...this.headers,
					'Referer': 'https://www.instagram.com/',
				}
			}, 2);

			const html = await response.text();

			// Check again for accessibility caption directly
			const directAccessibilityCaption = this.extractAccessibilityCaptionDirectly(html);

			// Extract OpenGraph data for better description
			const ogData: Record<string, string> = {};
			const ogMatches = Array.from(html.matchAll(/<meta property="og:([^"]+)" content="([^"]+)"/g));
			for (const match of ogMatches) {
				ogData[match[1]] = this.decodeHtmlEntities(match[2]);
			}

			// Check for real post description/caption
			const postCaption = this.extractPostCaptionFromHtml(html);

			// If found, wrap it with other extracted data
			if (directAccessibilityCaption || Object.keys(ogData).length > 0 || postCaption) {
				return {
					content: {
						direct_accessibility_caption: directAccessibilityCaption,
						og_data: Object.keys(ogData).length > 0 ? ogData : undefined,
						post_caption: postCaption,
						extracted_from: 'direct_html_search'
					},
					type: 'json'
				};
			}

			const jsonData = this.extractJsonFromHtml(html);

			return jsonData
				? { content: jsonData, type: 'json' }
				: { content: html, type: 'html' };
		}
	}

	// New method: directly target accessibility caption in HTML
	private extractAccessibilityCaptionDirectly(html: string): string | null {
		// Try various regexes to find the accessibility caption directly in the script tags
		const accessibilityCaptionPatterns = [
			/"accessibility_caption":"([^"]+?)"/,
			/'accessibility_caption':'([^']+?)'/,
			/accessibility_caption"?\s*:\s*"([^"]+?)"/,
			/accessibility_caption"?\s*:\s*'([^']+?)'/,
			// More aggressive regex that can find deeply nested accessibility captions
			/accessibility_caption[^:]*:[^"']*["']([^"']+?)["']/,
			// Look for it with exact phrase match in the entire HTML
			/Photo by[^"]+"([^"]+?)"/,
			/Photo shared by[^"]+"([^"]+?)"/,
			/Image may contain:[^"]+"([^"]+?)"/,
			/May be an image of[^"]+"([^"]+?)"/,
			/May be a picture of[^"]+"([^"]+?)"/
		];

		for (const pattern of accessibilityCaptionPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				return this.decodeHtmlEntities(match[1]);
			}
		}

		// If no specific match, look for any likely alt text in script blocks
		const scriptBlocks = html.match(/<script[^>]*>([\s\S]*?)<\/script>/g) || [];
		for (const script of scriptBlocks) {
			// Look for any JSON objects that might contain the caption
			const jsonMatches = script.match(/{[\s\S]*?}/) || [];
			for (const jsonStr of jsonMatches) {
				try {
					// Try to parse any JSON-like structures
					const json = JSON.parse(jsonStr.replace(/'/g, '"'));
					if (json.accessibility_caption) {
						return this.decodeHtmlEntities(json.accessibility_caption);
					}
				} catch {
					// Ignore parsing errors
				}
			}
		}

		return null;
	}

	private extractJsonFromHtml(html: string): Record<string, any> | null {
		// Prioritize patterns that most reliably contain post data
		const patterns = [
			{ regex: /window\.__additionalDataLoaded\('post',({.+?})\);<\/script>/ },
			{ regex: /window\._sharedData\s*=\s*({.+?});<\/script>/ },
			{ regex: /<script[^>]+id="__NEXT_DATA__"[^>]*>(.+?)<\/script>/ },
			{ regex: /window\.__additionalDataLoaded\s*\(\s*['"]\w+['"],\s*({.+?})\s*\)\s*;<\/script>/ },
			// Add new patterns to catch accessibility caption in other structures
			{ regex: /<script[^>]+type="application\/json"[^>]*>(.+?)<\/script>/ },
			{ regex: /<script[^>]+>window\._sharedData\s*=\s*({.+?});<\/script>/ },
			{ regex: /<script[^>]*>var\s+\w+\s*=\s*({.+?"accessibility_caption".+?});<\/script>/ }
		];

		for (const pattern of patterns) {
			const match = html.match(pattern.regex);
			if (match?.[1]) {
				try {
					return JSON.parse(pattern.regex.toString().includes('data-content')
						? this.decodeHtmlEntities(match[1])
						: match[1]);
				} catch (e) {
					console.warn(`Failed to parse JSON with pattern ${pattern.regex}`);
				}
			}
		}

		// Fallback to Open Graph data
		const ogData: Record<string, string> = {};
		const ogMatches = Array.from(html.matchAll(/<meta property="og:([^"]+)" content="([^"]+)"/g));

		if (ogMatches.length) {
			for (const match of ogMatches) {
				ogData[match[1]] = match[2];
			}
			return { og_data: ogData, extracted_from: 'meta_tags' };
		}

		return null;
	}

	private decodeHtmlEntities(str: string): string {
		if (!str) return '';

		try {
			// Step 1: Handle escaped quotes and slashes first
			let decoded = str
				.replace(/\\"/g, '"')
				.replace(/\\'/g, "'")
				.replace(/\\\//g, "/");

			// Step 2: Handle JavaScript unicode escapes
			decoded = decoded.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
				String.fromCodePoint(parseInt(hex, 16))
			);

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

	private async requestWithBackoff(url: string, options: RequestInit, retries = 3): Promise<Response> {
		let lastError;
		let delay = 1000;

		for (let attempt = 0; attempt < retries; attempt++) {
			try {
				return await fetch(url, options);
			} catch (error) {
				lastError = error;
				await new Promise(resolve => setTimeout(resolve, delay));
				delay *= 2; // Exponential backoff
			}
		}

		throw lastError || new Error('Failed after multiple attempts');
	}

	formatForAI(data: string | Record<string, any>): string {
		if (typeof data === 'string') {
			return this.extractMetadataFromHtml(data);
		}

		// Process direct accessibility caption and other extracted data
		if (data.direct_accessibility_caption || data.og_data || data.post_caption) {
			// Use the most informative source for the description/caption
			const accessibilityCaption = data.direct_accessibility_caption || '';
			// Prioritize actual post caption if available, fallback to OG description
			const postCaption = data.post_caption ||
				(data.og_data?.description ? data.og_data.description : '') ||
				'';

			// Extract metadata from the caption
			const mentions = this.extractMentions(accessibilityCaption || postCaption);
			const hashtags = this.extractHashtags(accessibilityCaption || postCaption);

			// Try to extract date information - Instagram captions often include "on [date]"
			let date = '';
			const dateMatch = accessibilityCaption.match(/on\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/);
			if (dateMatch && dateMatch[1]) {
				date = dateMatch[1];
			}

			// Try to extract username information
			let username = '';
			const usernameMatch = accessibilityCaption.match(/by\s+([A-Za-z0-9._\s\u00C0-\u00FF]+?)(?=\s+on|\s+tagging|\.|\,|$)/);
			if (usernameMatch && usernameMatch[1]) {
				username = usernameMatch[1].trim();
			}

			// Extract post content from the accessibility description if we still don't have a caption
			let derivedDescription = '';
			if (!postCaption && accessibilityCaption) {
				derivedDescription = accessibilityCaption;
				// Remove phrases like "Photo by", "May be an image of", etc.
				derivedDescription = derivedDescription.replace(/^(Photo (shared )?by|Image may contain:|May be (an image|a picture) of).*?(\.|\s-\s)/, '');
				// Clean up any leading/trailing punctuation
				derivedDescription = derivedDescription.trim().replace(/^[.,\s]+|[.,\s]+$/g, '');
			}

			// Get a good title from OG data if available
			const title = data.og_data?.title || '';

			// Use real post caption > derived description > fallback to image description
			const description = postCaption || derivedDescription || (accessibilityCaption ? 'Instagram post' : '');

			return JSON.stringify({
				_type: 'instagram',
				caption: postCaption || derivedDescription,
				title: title,
				accessibility_caption: accessibilityCaption,
				user: username ? { username } : (data.og_data?.site_name ? { username: data.og_data.site_name } : {}),
				mentions,
				hashtags,
				date,
				location: '',
				description: description,
				media: [{ type: 'photo', url: data.og_data?.image || '' }]
			}, null, 2);
		}

		const mediaData = this.extractMediaData(data);
		if (!mediaData) {
			return JSON.stringify({ _type: 'instagram', error: 'Could not extract media data' });
		}

		// Extract core data
		const caption = this.getCaption(mediaData);
		const accessibilityCaption = this.getAccessibilityCaption(mediaData);

		return JSON.stringify({
			_type: 'instagram',
			caption,
			accessibility_caption: accessibilityCaption,
			user: this.getUserInfo(mediaData),
			location: mediaData.location,
			media: this.getMediaInfo(mediaData),
			mentions: this.extractMentions(caption),
			hashtags: this.extractHashtags(caption),
			description: caption || '',
			timestamps: {
				taken_at: mediaData.taken_at_timestamp,
			},
		}, null, 2);
	}

	private extractMediaData(data: Record<string, any>): any {
		// Handle direct accessibility caption extraction and other extracted data
		if (data.direct_accessibility_caption || data.og_data || data.post_caption) {
			return {
				accessibility_caption: data.direct_accessibility_caption || '',
				edge_media_to_caption: {
					edges: [{
						node: {
							text: data.post_caption || (data.og_data?.description || '')
						}
					}]
				},
				owner: data.og_data?.site_name ? { username: data.og_data.site_name } : {},
				display_url: data.og_data?.image || '',
				taken_at_timestamp: null,
				location: data.og_data?.location ? { name: data.og_data.location } : null,
			};
		}

		// Extract from various JSON structures - ordered by reliability
		if (data.graphql?.shortcode_media) {
			return data.graphql.shortcode_media;
		} else if (data.items?.[0]) {
			return data.items[0];
		} else if (data.data?.shortcode_media) {
			return data.data.shortcode_media;
		} else if (data.entry_data?.PostPage?.[0]?.graphql?.shortcode_media) {
			return data.entry_data.PostPage[0].graphql.shortcode_media;
		} else if (data.props?.pageProps?.mediaData) {
			return data.props.pageProps.mediaData;
		} else if (data.og_data) {
			// Synthesize media data from OG data
			return {
				__typename: 'GraphImage',
				display_url: data.og_data.image,
				accessibility_caption: data.og_data.description || data.og_data.title,
				taken_at_timestamp: null,
				location: data.og_data.location ? { name: data.og_data.location } : null,
				owner: data.og_data.username ? { username: data.og_data.username } : null,
				edge_media_to_caption: {
					edges: [{ node: { text: data.og_data.description || data.og_data.title } }],
				},
			};
		}

		return data; // Last resort
	}

	// Similar to outgram's approach, directly extract caption from the correct field
	private getCaption(media: any): string {
		return media.edge_media_to_caption?.edges?.[0]?.node?.text ||
			media.caption?.text ||
			media.caption ||
			'';
	}

	/**
	 * Extract accessibility caption using a reliable hierarchy of fields
	 * Based on outgram's implementation but with additional checks
	 */
	private getAccessibilityCaption(media: any): string {
		// If we already have a direct accessibility caption, use it
		if (media.direct_accessibility_caption) {
			return this.decodeHtmlEntities(media.direct_accessibility_caption);
		}

		// Direct field - most posts have this at the top level
		if (typeof media.accessibility_caption === 'string') {
			return this.decodeHtmlEntities(media.accessibility_caption);
		}

		// Check carousel items - important for multi-image posts
		if (media.edge_sidecar_to_children?.edges?.length) {
			for (const edge of media.edge_sidecar_to_children.edges) {
				if (edge.node?.accessibility_caption) {
					return this.decodeHtmlEntities(edge.node.accessibility_caption);
				}
			}
		}

		// Alternative locations
		if (media.carousel_media?.length) {
			for (const item of media.carousel_media) {
				if (item.accessibility_caption) {
					return this.decodeHtmlEntities(item.accessibility_caption);
				}
			}
		}

		// Mobile API locations (based on instaloader structure)
		if (media.media?.[0]?.accessibility_caption) {
			return this.decodeHtmlEntities(media.media[0].accessibility_caption);
		}

		// Check in structured fields from the iPhone API
		if (media.image_versions2?.candidates?.[0]?.accessibility_caption) {
			return this.decodeHtmlEntities(media.image_versions2.candidates[0].accessibility_caption);
		}

		// Check in private API fields
		if (media.media_or_ad?.accessibility_caption) {
			return this.decodeHtmlEntities(media.media_or_ad.accessibility_caption);
		}

		// ALT text field - sometimes used instead
		if (media.alt_text) {
			return this.decodeHtmlEntities(media.alt_text);
		}

		return '';
	}

	private getUserInfo(media: any): Record<string, any> {
		const owner = media.owner || media.user;
		if (!owner) return {};

		return {
			username: owner.username,
			full_name: owner.full_name,
			verified: owner.is_verified,
		};
	}

	private getMediaInfo(media: any): Record<string, any>[] {
		// If we have direct accessibility caption, return minimal structure
		if (media.direct_accessibility_caption) {
			return [{
				type: 'photo', // Default to photo when we don't know
				accessibility_caption: media.direct_accessibility_caption
			}];
		}

		const getMediaType = (item: any) =>
			this.mediaTypes[item.__typename as keyof typeof this.mediaTypes] ||
			(item.video_url ? 'video' : 'photo');

		// Handle carousel/multiple items
		if (media.edge_sidecar_to_children?.edges?.length) {
			return media.edge_sidecar_to_children.edges.map((e: any) => ({
				type: getMediaType(e.node),
				url: e.node.display_url,
				video_url: e.node.video_url,
				accessibility_caption: e.node.accessibility_caption,
			}));
		} else if (media.carousel_media?.length) {
			return media.carousel_media.map((item: any) => ({
				type: getMediaType(item),
				url: item.image_versions2?.candidates?.[0]?.url || item.display_url,
				video_url: item.video_versions?.[0]?.url,
				accessibility_caption: item.accessibility_caption,
			}));
		}

		// Single item
		return [{
			type: getMediaType(media),
			url: media.display_url || media.image_versions2?.candidates?.[0]?.url,
			video_url: media.video_url,
			accessibility_caption: media.accessibility_caption,
		}];
	}

	// Improved method to extract metadata from HTML
	private extractMetadataFromHtml(html: string): string {
		try {
			// First check for direct accessibility caption
			const directCaption = this.extractAccessibilityCaptionDirectly(html);
			const postCaption = this.extractPostCaptionFromHtml(html);

			// Extract comprehensive OpenGraph data
			const ogData: Record<string, string> = {};
			const metaPatterns = [
				/<meta\s+property="og:([^"]+)"\s+content="([^"]*)"/gi,
				/<meta\s+name="og:([^"]+)"\s+content="([^"]*)"/gi,
				/<meta\s+property="twitter:([^"]+)"\s+content="([^"]*)"/gi,
				/<meta\s+name="twitter:([^"]+)"\s+content="([^"]*)"/gi,
				/<meta\s+name="description"\s+content="([^"]*)"/gi
			];

			for (const pattern of metaPatterns) {
				let match;
				// Reset the regex for each iteration
				pattern.lastIndex = 0;
				while ((match = pattern.exec(html)) !== null) {
					if (pattern.source.includes('description') && match[1]) {
						// Handle the description-only pattern
						ogData['description'] = this.decodeHtmlEntities(match[1]);
					} else if (match[1] && match[2]) {
						ogData[match[1]] = this.decodeHtmlEntities(match[2]);
					}
				}
			}

			// Search for JSON+LD structured data which often contains rich info
			const jsonLdMatch = html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/i);
			let jsonLdData = null;
			if (jsonLdMatch && jsonLdMatch[1]) {
				try {
					jsonLdData = JSON.parse(jsonLdMatch[1]);
					// Extract useful fields from JSON-LD if available
					if (jsonLdData) {
						if (!ogData.description && jsonLdData.description) {
							ogData.description = this.decodeHtmlEntities(jsonLdData.description);
						}
						if (!ogData.title && jsonLdData.name) {
							ogData.title = this.decodeHtmlEntities(jsonLdData.name);
						}
						if (!ogData.image && jsonLdData.image) {
							ogData.image = this.decodeHtmlEntities(
								Array.isArray(jsonLdData.image) ? jsonLdData.image[0] : jsonLdData.image
							);
						}
					}
				} catch (e) {
					// Ignore JSON parsing errors
				}
			}

			if (directCaption) {
				// Extract metadata from the caption
				const mentions = this.extractMentions(directCaption);
				const hashtags = this.extractHashtags(directCaption);

				// Try to extract date information
				let date = '';
				const dateMatch = directCaption.match(/on\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/);
				if (dateMatch && dateMatch[1]) {
					date = dateMatch[1];
				}

				// Try to extract username information
				let username = '';
				const usernameMatch = directCaption.match(/by\s+([A-Za-z0-9._\s\u00C0-\u00FF]+?)(?=\s+on|\s+tagging|\.|\,|$)/);
				if (usernameMatch && usernameMatch[1]) {
					username = usernameMatch[1].trim();
				}

				// Extract post content from the accessibility description
				let description = directCaption;

				// Remove phrases like "Photo by", "May be an image of", etc.
				description = description.replace(/^(Photo (shared )?by|Image may contain:|May be (an image|a picture) of).*?(\.|\s-\s)/, '');

				// Clean up any leading/trailing punctuation
				description = description.trim().replace(/^[.,\s]+|[.,\s]+$/g, '');

				// Use real post caption if available over the derived description
				const finalDescription = postCaption || description || '';

				return JSON.stringify({
					_type: 'instagram',
					caption: finalDescription,
					accessibility_caption: directCaption,
					user: username ? { username } : (ogData.site_name ? { username: ogData.site_name } : {}),
					mentions,
					hashtags,
					date,
					location: '',
					description: finalDescription,
					media: [{ url: ogData.image || '', type: 'photo' }],
					og_data: Object.keys(ogData).length > 0 ? ogData : undefined
				}, null, 2);
			}

			// If no accessibility caption but we have OG data
			if (Object.keys(ogData).length > 0 || postCaption) {
				return JSON.stringify({
					_type: 'instagram',
					caption: postCaption || ogData.description || '',
					accessibility_caption: '',
					media: [{ url: ogData.image || '', type: 'photo' }],
					hashtags: this.extractHashtags(postCaption || ogData.description || ''),
					mentions: this.extractMentions(postCaption || ogData.description || ''),
					description: postCaption || ogData.description || '',
					user: ogData.site_name ? { username: ogData.site_name } : {},
					og_data: ogData
				}, null, 2);
			}

			const title = this.extractFromHtml(html, 'meta[property="og:title"]', 'content') || '';
			const description = this.extractFromHtml(html, 'meta[property="og:description"]', 'content') || '';
			const image = this.extractFromHtml(html, 'meta[property="og:image"]', 'content') || '';

			return JSON.stringify({
				_type: 'instagram',
				caption: postCaption || description || title,
				accessibility_caption: directCaption || description,
				media: [{ url: image, type: 'photo' }],
				hashtags: this.extractHashtags(description || title),
				mentions: this.extractMentions(description || title),
				description: postCaption || description || title,
			}, null, 2);
		} catch (e) {
			return JSON.stringify({ _type: 'instagram', error: 'Could not parse HTML' });
		}
	}

	private extractFromHtml(html: string, selector: string, attribute: string): string | null {
		if (typeof html !== 'string') return null;
		const match = html.match(new RegExp(`<${selector.split('[')[0]}[^>]*${selector.split('[')[1]}[^>]*${attribute}="([^"]*)"`, 'i'));
		return match ? this.decodeHtmlEntities(match[1]) : null;
	}

	private extractMentions(text: string): string[] {
		if (!text) return [];
		const mentions = text.match(/@(\w+)/g) || [];
		return mentions.map(mention => mention.trim());
	}

	private extractHashtags(text: string): string[] {
		if (!text) return [];
		const hashtags = text.match(/#(\w+)/g) || [];
		return hashtags.map(hashtag => hashtag.trim());
	}

	/**
	 * Recursively cleans all string values in an object
	 * to properly decode escaped characters and HTML entities
	 */
	private cleanAllTextFields(obj: any): any {
		if (!obj) return obj;

		if (typeof obj === 'string') {
			return this.decodeHtmlEntities(obj);
		}

		if (Array.isArray(obj)) {
			return obj.map(item => this.cleanAllTextFields(item));
		}

		if (typeof obj === 'object') {
			const result: Record<string, any> = {};
			for (const [key, value] of Object.entries(obj)) {
				result[key] = this.cleanAllTextFields(value);
			}
			return result;
		}

		return obj;
	}

	// Updated parse method that replaces previous implementations
	async parseURL(url: string): Promise<LinkEntry['details']> {
		const data = await this.fetchAndExtractFromHTML(url);

		if (!data) {
			throw new Error("Failed to extract data from Instagram post");
		}

		// Clean all text fields before processing
		const cleanedData = this.cleanAllTextFields(data.content);

		// Create base details structure
		const basicDetails: LinkEntry['details'] = {
			title: 'Instagram Post',
			date: '',
			time: '',
			location: '',
			organizer: '',
			description: '',
			price: '',
			accessibility_caption: '',
		};

		try {
			// First check if we have OG data from the extraction
			if (typeof cleanedData === 'object') {
				// Handle direct extractions from HTML
				if (cleanedData.direct_accessibility_caption || cleanedData.og_data || cleanedData.post_caption) {
					const accessibilityCaption = cleanedData.direct_accessibility_caption || '';
					const ogData = cleanedData.og_data || {};

					// Use post caption from various sources in priority order
					const postCaption = cleanedData.post_caption || ogData.description || '';

					// Extract a clean description from the accessibility caption if needed
					let derivedDescription = '';
					if (!postCaption && accessibilityCaption) {
						derivedDescription = accessibilityCaption.replace(/^(Photo (shared )?by|Image may contain:|May be (an image|a picture) of).*?(\.|\s-\s)/, '');
						derivedDescription = derivedDescription.trim().replace(/^[.,\s]+|[.,\s]+$/g, '');
					}

					// Get the best description in priority order
					const description = postCaption || derivedDescription || '';

					// Extract date if possible (e.g., "on March 01, 2025")
					let date = '';
					if (accessibilityCaption) {
						const dateMatch = accessibilityCaption.match(/on\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/);
						if (dateMatch && dateMatch[1]) {
							date = dateMatch[1];
						}
					}

					// Extract username/organizer
					let organizer = '';
					if (accessibilityCaption) {
						const usernameMatch = accessibilityCaption.match(/by\s+([A-Za-z0-9._\s\u00C0-\u00FF]+?)(?=\s+on|\s+tagging|\.|\,|$)/);
						if (usernameMatch && usernameMatch[1]) {
							organizer = `@${usernameMatch[1].trim()}`;
						}
					} else if (ogData.site_name) {
						organizer = ogData.site_name;
					}

					// Get image URL if available
					const imageUrl = ogData.image || '';

					// Determine the title - use a portion of the description if we don't have a specific title
					const title = ogData.title || (description ? description.substring(0, 80) : accessibilityCaption ? accessibilityCaption.substring(0, 80) : 'Instagram Post');

					return {
						...basicDetails,
						title,
						date,
						organizer,
						image: imageUrl,
						location: ogData.location || '',
						description,
						accessibility_caption: accessibilityCaption,
					};
				}
			}

			const mediaData = this.extractMediaData(cleanedData);
			if (!mediaData) return basicDetails;

			// Get accessibility caption if available
			const accessibilityCaption = this.getAccessibilityCaption(cleanedData);

			// Get caption if available
			const caption = this.getCaption(cleanedData);

			// Get media info for thumbnail
			const mediaInfo = this.getMediaInfo(mediaData);

			return {
				...basicDetails,
				title: caption ? caption.substring(0, 80) : (accessibilityCaption ? accessibilityCaption.substring(0, 80) : basicDetails.title),
				image: mediaInfo[0]?.url || '',
				date: mediaData.taken_at_timestamp ? new Date(mediaData.taken_at_timestamp * 1000).toISOString() : '',
				location: mediaData.location?.name || '',
				organizer: mediaData.owner?.username ? `@${mediaData.owner.username}` : '',
				description: caption || '',
				accessibility_caption: accessibilityCaption || '',
			};
		} catch (e) {
			console.error('Instagram parsing error:', e);
			return basicDetails;
		}
	}

	// Alias to maintain backward compatibility
	async parse(url: string): Promise<LinkEntry['details']> {
		return this.parseURL(url);
	}

	// New method to extract post caption from HTML
	private extractPostCaptionFromHtml(html: string): string | null {
		// Look for common patterns where Instagram embeds the post text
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
			/shared a post[:\s]+["']([^"']+)["']/i
		];

		for (const pattern of captionPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				const caption = this.decodeHtmlEntities(match[1]);
				// Filter out common non-content text
				if (caption && !caption.match(/^(Photo|Video) (shared )?by/) &&
					!caption.includes("on Instagram") &&
					!caption.match(/^May be (an image|a video)/) &&
					caption.length > 5) {
					return caption;
				}
			}
		}

		return null;
	}
}
