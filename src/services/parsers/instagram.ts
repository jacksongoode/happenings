import { LinkEntry } from '../links';
import { InstagramHtmlExtractor } from './instagram-html-extractor';

export class InstagramParser {
	private readonly extractor = new InstagramHtmlExtractor();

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
			// First try with mobile user agent
			const response = await this.requestWithBackoff(
				url,
				{
					headers: {
						...this.headers,
						'User-Agent':
							'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1',
						Referer: 'https://www.instagram.com/',
						'sec-ch-ua-mobile': '?1',
					},
				},
				2,
			);

			if (!response.ok) {
				throw new Error(`Request failed with status ${response.status}`);
			}

			const html = await response.text();

			// Extract all relevant data from HTML at once
			const extractedData = this.extractor.extractDataFromHtml(html);
			const { accessibilityCaption, postCaption, jsonData, ogData } = extractedData;

			// If we found any extracted data, wrap it in JSON
			if (accessibilityCaption || (ogData && Object.keys(ogData).length > 0) || postCaption) {
				return {
					content: {
						direct_accessibility_caption: accessibilityCaption,
						og_data: ogData && Object.keys(ogData).length > 0 ? ogData : undefined,
						post_caption: postCaption,
						extracted_from: 'direct_html_search',
					},
					type: 'json',
				};
			}

			return jsonData ? { content: jsonData, type: 'json' } : { content: html, type: 'html' };
		} catch {
			// Fall back to desktop user agent
			const response = await this.requestWithBackoff(
				url,
				{
					headers: {
						...this.headers,
						Referer: 'https://www.instagram.com/',
					},
				},
				2,
			);

			const html = await response.text();

			// Extract all relevant data from HTML at once
			const extractedData = this.extractor.extractDataFromHtml(html);
			const { accessibilityCaption, postCaption, jsonData, ogData } = extractedData;

			// If we found any extracted data, wrap it in JSON
			if (accessibilityCaption || (ogData && Object.keys(ogData).length > 0) || postCaption) {
				return {
					content: {
						direct_accessibility_caption: accessibilityCaption,
						og_data: ogData && Object.keys(ogData).length > 0 ? ogData : undefined,
						post_caption: postCaption,
						extracted_from: 'direct_html_search_fallback',
					},
					type: 'json',
				};
			}

			return jsonData ? { content: jsonData, type: 'json' } : { content: html, type: 'html' };
		}
	}

	/**
	 * Legacy method maintained for compatibility - extracts accessibility caption
	 * Uses the consolidated extractDataFromHtml method
	 */
	private extractAccessibilityCaption(source: string | Record<string, any>): string {
		// If we're dealing with HTML content
		if (typeof source === 'string') {
			const extractedData = this.extractor.extractDataFromHtml(source);
			return extractedData.accessibilityCaption || '';
		}
		// If we're dealing with a structured object (JSON data)
		else {
			const media = source;

			// Check all possible locations for accessibility caption in order of reliability
			const possibleSources = [
				// Direct fields
				media.direct_accessibility_caption,
				media.accessibility_caption,

				// Function to check nested arrays
				...(media.edge_sidecar_to_children?.edges || []).map((edge: any) => edge.node?.accessibility_caption).filter(Boolean),

				...(media.carousel_media || []).map((item: any) => item.accessibility_caption).filter(Boolean),

				// Mobile API specific fields
				media.media?.[0]?.accessibility_caption,
				media.image_versions2?.candidates?.[0]?.accessibility_caption,
				media.media_or_ad?.accessibility_caption,

				// ALT text field - sometimes used instead
				media.alt_text,
			];

			// Return the first valid caption found
			for (const source of possibleSources) {
				if (typeof source === 'string') {
					return this.extractor.decodeHtmlEntities(source);
				}
			}

			return '';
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
				await new Promise((resolve) => setTimeout(resolve, delay));
				delay *= 2; // Exponential backoff
			}
		}

		throw lastError;
	}

	// These methods are being replaced by the consolidated extractor methods
	// They are kept as thin wrappers for compatibility
	private extractJsonFromHtml(html: string): Record<string, any> | null {
		return this.extractor.extractDataFromHtml(html).jsonData || null;
	}

	private extractPostCaptionFromHtml(html: string): string | null {
		return this.extractor.extractDataFromHtml(html).postCaption || null;
	}

	private extractMediaData(data: Record<string, any>): any {
		// Handle direct accessibility caption extraction and other extracted data
		if (data.direct_accessibility_caption || data.og_data || data.post_caption) {
			return {
				accessibility_caption: data.direct_accessibility_caption || '',
				edge_media_to_caption: {
					edges: [
						{
							node: {
								text: data.post_caption || data.og_data?.description || '',
							},
						},
					],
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

	// Consolidated method to extract caption from media data
	private getCaption(media: any): string {
		return media.edge_media_to_caption?.edges?.[0]?.node?.text || media.caption?.text || media.caption || '';
	}

	private getUserInfo(media: any): Record<string, any> {
		const owner = media.owner || media.user;

		if (!owner) return {};

		return {
			id: owner.id,
			username: owner.username,
			full_name: owner.full_name,
			verified: owner.is_verified,
		};
	}

	private getMediaInfo(media: any): Record<string, any>[] {
		// Helper function to determine media type
		const getMediaType = (item: any) =>
			this.mediaTypes[item.__typename as keyof typeof this.mediaTypes] || (item.video_url ? 'video' : 'photo');

		// Handle direct accessibility caption case
		if (media.direct_accessibility_caption) {
			return [
				{
					type: 'photo', // Default to photo when we don't know
					accessibility_caption: media.direct_accessibility_caption,
				},
			];
		}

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
		return [
			{
				type: getMediaType(media),
				url: media.display_url || media.image_versions2?.candidates?.[0]?.url,
				video_url: media.video_url,
				accessibility_caption: media.accessibility_caption,
			},
		];
	}

	// Improved method to extract metadata from HTML
	private extractMetadataFromHtml(html: string): string {
		try {
			// Extract all data from HTML in one go
			const extractedData = this.extractor.extractDataFromHtml(html);
			const directCaption = extractedData.accessibilityCaption;
			const postCaption = extractedData.postCaption;
			const ogData = extractedData.ogData || {};

			// Extract comprehensive OpenGraph data if not already extracted
			if (!extractedData.ogData) {
				const metaPatterns = [
					/<meta\s+property="og:([^"]+)"\s+content="([^"]*)"/gi,
					/<meta\s+name="og:([^"]+)"\s+content="([^"]*)"/gi,
					/<meta\s+property="twitter:([^"]+)"\s+content="([^"]*)"/gi,
					/<meta\s+name="twitter:([^"]+)"\s+content="([^"]*)"/gi,
					/<meta\s+name="description"\s+content="([^"]*)"/gi,
				];

				for (const pattern of metaPatterns) {
					let match;
					// Reset the regex for each iteration
					pattern.lastIndex = 0;
					while ((match = pattern.exec(html)) !== null) {
						if (pattern.source.includes('description') && match[1]) {
							// Handle the description-only pattern
							ogData['description'] = this.extractor.decodeHtmlEntities(match[1]);
						} else if (match[1] && match[2]) {
							ogData[match[1]] = this.extractor.decodeHtmlEntities(match[2]);
						}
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
							ogData.description = this.extractor.decodeHtmlEntities(jsonLdData.description);
						}
						if (!ogData.title && jsonLdData.name) {
							ogData.title = this.extractor.decodeHtmlEntities(jsonLdData.name);
						}
						if (!ogData.image && jsonLdData.image) {
							ogData.image = this.extractor.decodeHtmlEntities(Array.isArray(jsonLdData.image) ? jsonLdData.image[0] : jsonLdData.image);
						}
					}
				} catch (e) {
					// Ignore JSON parsing errors
				}
			}

			if (directCaption) {
				// Prioritize a clean format for the accessibility caption
				// Remove Instagram's typical preamble
				const cleanedCaption = directCaption.replace(/^(Photo|Image may contain:|May be an image of|May be a picture of)/, '').trim();

				return JSON.stringify(
					{
						_type: 'instagram',
						accessibility_caption: directCaption,
						title: ogData.title || '',
						description: postCaption || cleanedCaption || ogData.description || '',
						image: ogData.image || '',
						url: ogData.url || '',
					},
					null,
					2,
				);
			}

			// Extract username and location
			const username =
				this.extractor.extractFromHtml(html, 'a[href*="/"]', 'title') ||
				this.extractor.extractFromHtml(html, 'a[href*="/"]', 'alt') ||
				ogData.site_name ||
				'';

			// Determine content type and basic details
			const isVideo = html.includes('video') || html.includes('VideoObject');
			const contentType = isVideo ? 'Video' : 'Photo';
			const title = ogData.title || `Instagram ${contentType}`;
			const image = ogData.image || '';
			const description = postCaption || ogData.description || '';

			// Return structured data
			return JSON.stringify(
				{
					_type: 'instagram',
					title,
					description,
					image,
					username: username,
					url: ogData.url || '',
					type: contentType.toLowerCase(),
					media: [{ url: image, type: 'photo' }],
					hashtags: this.extractor.extractHashtags(description || title),
					mentions: this.extractor.extractMentions(description || title),
				},
				null,
				2,
			);
		} catch (e) {
			return JSON.stringify({ _type: 'instagram', error: 'Could not parse HTML' });
		}
	}

	async parseURL(url: string): Promise<LinkEntry['details']> {
		// Clean the URL parameters for more consistent results
		const cleanUrl = url.split('?')[0].split('#')[0];

		try {
			// Fetch content using our robust fetcher which tries multiple methods
			const { content, type } = await this.fetchContent(cleanUrl);

			return this.parse(type === 'json' ? JSON.stringify(content) : (content as string));
		} catch (e) {
			console.error('Error parsing Instagram URL:', e);
			return {
				title: 'Instagram Post',
				description: 'Could not load details',
				error: e instanceof Error ? e.message : String(e),
				date: '',
				time: '',
				location: '',
				organizer: '',
				price: '',
			};
		}
	}

	async parse(url: string): Promise<LinkEntry['details']> {
		// Check if URL starts with http
		if (url.startsWith('http')) {
			return this.parseURL(url);
		}

		let data: string | Record<string, any> = url;

		// Check if the input is a JSON string
		if (typeof url === 'string') {
			try {
				data = JSON.parse(url);
			} catch {
				// Not JSON, assume HTML
				return JSON.parse(this.extractMetadataFromHtml(url));
			}
		}

		// Clean all text fields before processing
		const cleanedData = this.extractor.cleanAllTextFields(data);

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
						derivedDescription = accessibilityCaption
							.replace(/^(Photo|Image may contain:|May be an image of|May be a picture of)/, '')
							.trim();
					}

					// Extract hashtags and mentions
					const hashtags = this.extractor.extractHashtags(postCaption || derivedDescription);
					const mentions = this.extractor.extractMentions(postCaption || derivedDescription);

					return {
						...basicDetails,
						title: ogData.title || 'Instagram Post',
						description: postCaption || derivedDescription,
						image: ogData.image || '',
						accessibility_caption: accessibilityCaption,
						hashtags,
						mentions,
					};
				}
			}

			const mediaData = this.extractMediaData(cleanedData);
			if (!mediaData) return basicDetails;

			// Get accessibility caption if available
			const accessibilityCaption = this.extractAccessibilityCaption(cleanedData);

			// Get caption if available
			const caption = this.getCaption(mediaData);

			// Get media info for thumbnail
			const mediaInfo = this.getMediaInfo(mediaData);

			// Get image URL using our comprehensive extraction method
			const imageUrl = this.extractImageUrl(cleanedData) ||
				mediaInfo[0]?.url ||
				mediaData.display_url ||
				mediaData.image_versions2?.candidates?.[0]?.url ||
				'';

			return {
				...basicDetails,
				title: caption ? caption.substring(0, 80) : accessibilityCaption ? accessibilityCaption.substring(0, 80) : basicDetails.title,
				description: caption || accessibilityCaption || '',
				accessibility_caption: accessibilityCaption,
				media: mediaInfo,
				hashtags: this.extractor.extractHashtags(caption || accessibilityCaption),
				mentions: this.extractor.extractMentions(caption || accessibilityCaption),
				image: imageUrl,
				user: this.getUserInfo(mediaData),
			};
		} catch (e) {
			console.error('Error parsing Instagram data:', e);
			return basicDetails;
		}
	}

	private extractImageUrl(data: string | Record<string, any>): string | null {
		try {
			// If the input is a string, try to parse it as JSON
			if (typeof data === 'string') {
				try {
					// Try parsing it as JSON first
					const parsed = JSON.parse(data);
					return this.extractImageUrl(parsed);
				} catch {
					// If it's not valid JSON, try extracting from HTML
					// First check if we can extract JSON data from HTML
					const extracted = this.extractJsonFromHtml(data);
					if (extracted) {
						return this.extractImageUrl(extracted);
					}

					// Last resort: regex match for Instagram CDN URLs
					const imageMatch = data.match(/https:\/\/scontent[^"'\s]+/);
					if (imageMatch) {
						return imageMatch[0];
					}

					return null;
				}
			}

			// Direct object path checks for different Instagram data structures
			if (data.image) {
				return data.image;
			}

			if (data.media && data.media.length > 0 && data.media[0].url) {
				return data.media[0].url;
			}

			if (data.display_url) {
				return data.display_url;
			}

			if (data.image_versions2?.candidates?.length > 0) {
				return data.image_versions2.candidates[0].url;
			}

			// Extract from media data if available
			const mediaData = this.extractMediaData(data);
			if (mediaData) {
				if (mediaData.display_url) {
					return mediaData.display_url;
				}

				if (mediaData.image_versions2?.candidates?.length > 0) {
					return mediaData.image_versions2.candidates[0].url;
				}

				// Get media information
				const mediaInfo = this.getMediaInfo(mediaData);
				if (mediaInfo.length > 0 && mediaInfo[0].url) {
					return mediaInfo[0].url;
				}
			}

			// Check og_data for image
			if (data.og_data?.image) {
				return data.og_data.image;
			}

			return null;
		} catch (e) {
			return null;
		}
	}

	formatForAI(data: string | Record<string, any>): string {
		try {
			// If the input is a string, try to parse it as JSON
			if (typeof data === 'string') {
				try {
					const parsed = JSON.parse(data);
					return this.formatForAI(parsed);
				} catch {
					// If it's not valid JSON, assume it's HTML
					return this.extractMetadataFromHtml(data);
				}
			}

			// If we got an object directly, format it
			const mediaData = this.extractMediaData(data);
			if (!mediaData) {
				return JSON.stringify({ _type: 'instagram', error: 'Could not extract media data' });
			}

			// Extract core data
			const caption = this.getCaption(mediaData);
			const accessibilityCaption = this.extractAccessibilityCaption(mediaData);

			// Get media information and ensure we extract the image URL
			const mediaInfo = this.getMediaInfo(mediaData);
			const imageUrl = this.extractImageUrl(data) || mediaData.display_url || mediaData.image_versions2?.candidates?.[0]?.url || mediaInfo[0]?.url || '';

			return JSON.stringify(
				{
					_type: 'instagram',
					caption,
					accessibility_caption: accessibilityCaption,
					user: this.getUserInfo(mediaData),
					media: mediaInfo,
					image: imageUrl,
					hashtags: this.extractor.extractHashtags(caption),
					mentions: this.extractor.extractMentions(caption),
				},
				null,
				2,
			);
		} catch (e) {
			return JSON.stringify({ _type: 'instagram', error: String(e) });
		}
	}
}
