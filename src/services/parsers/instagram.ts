import { LinkEntry } from '../links';

export class InstagramParser {
	private readonly variations = [
		// First try: Standard API with __a=1&__d=dis
		{
			url: (u: URL) => {
				const path = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
				u.pathname = path;
				u.searchParams.set('__a', '1');
				u.searchParams.set('__d', 'dis');
				return u;
			},
		},
		// Second try: Original URL without params
		{
			url: (u: URL) => {
				const path = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
				u.pathname = path;
				u.searchParams.delete('__a');
				u.searchParams.delete('__d');
				return u;
			},
		},
	];

	private readonly headers = {
		'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
		Accept: 'text/html,application/json,application/xhtml+xml;q=0.9,image/webp,*/*;q=0.8',
		'Accept-Language': 'en-US,en;q=0.5',
		'Accept-Encoding': 'gzip, deflate, br',
		DNT: '1',
		Connection: 'keep-alive',
		'Sec-Fetch-Dest': 'document',
		'Sec-Fetch-Mode': 'navigate',
		'Sec-Fetch-Site': 'none',
		Pragma: 'no-cache',
		'Cache-Control': 'no-cache',
	};

	async fetchContent(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }> {
		// Try each variation of the Instagram API
		for (const variation of this.variations) {
			try {
				const jsonUrl = variation.url(new URL(url));
				console.log('Trying Instagram endpoint:', jsonUrl.toString());

				const response = await fetch(jsonUrl.toString(), { headers: this.headers });

				if (response.ok) {
					const contentType = response.headers.get('content-type');
					console.log('Response content type:', contentType);

					if (contentType?.includes('application/json')) {
						const jsonData = (await response.json()) as Record<string, any>;

						// Check if response indicates login required
						if (jsonData.require_login || jsonData.message?.includes('login')) {
							console.log('Login required for:', jsonUrl.toString());
							continue;
						}

						return { content: jsonData, type: 'json' };
					} else {
						const htmlContent = await response.text();
						return { content: htmlContent, type: 'html' };
					}
				}
			} catch (error) {
				console.log('Error trying variation:', error);
				continue;
			}
		}

		// If all variations fail, try a regular fetch
		try {
			const response = await fetch(url, {
				headers: {
					'User-Agent': this.headers['User-Agent'],
					Accept: this.headers['Accept'],
					'Accept-Language': this.headers['Accept-Language'],
				},
			});

			if (response.ok) {
				const htmlContent = await response.text();
				return { content: htmlContent, type: 'html' };
			}
		} catch (error) {
			console.error('Final fetch attempt failed:', error);
		}

		throw new Error('Failed to fetch Instagram content');
	}

	formatForAI(data: string | Record<string, any>, parsedDetails?: LinkEntry['details']): string {
		if (typeof data === 'string') {
			return data; // Return cleaned HTML for AI processing
		}

		// For JSON data, create a structured format
		const details = parsedDetails || {
			title: '',
			date: '',
			time: '',
			location: '',
			description: '',
			price: '',
			organizer: '',
		};

		// For JSON data, create a structured format
		return `
			Title: ${details.title}
			Date: ${details.date}
			Time: ${details.time}
			Location: ${details.location}
			Description: ${details.description}
			Price: ${details.price}
			Organizer: ${details.organizer}
			${
				data.graphql?.shortcode_media
					? `
			Caption: ${data.graphql?.shortcode_media?.edge_media_to_caption?.edges?.[0]?.node?.text || ''}
			Accessibility Caption: ${
				data.graphql?.shortcode_media?.accessibility_caption ||
				data.graphql?.shortcode_media?.edge_sidecar_to_children?.edges?.[0]?.node?.accessibility_caption ||
				''
			}
			Timestamp: ${
				data.graphql?.shortcode_media?.taken_at_timestamp
					? new Date(data.graphql?.shortcode_media?.taken_at_timestamp * 1000).toISOString()
					: ''
			}
			`
					: ''
			}
		`.trim();
	}

	parse(data: string | Record<string, any>): LinkEntry['details'] {
		// If data is a string, it's HTML content
		if (typeof data === 'string') {
			// Try parsing as JSON first in case it's a JSON string with prefix
			try {
				const cleanedJson = this.cleanJsonResponse(data);
				const jsonData = JSON.parse(cleanedJson);
				return this.parseJson(jsonData);
			} catch (e) {
				// If JSON parsing fails, treat as HTML
				return this.parseHtml(data);
			}
		}
		// Otherwise it's JSON data
		return this.parseJson(data);
	}

	private cleanJsonResponse(response: string): string {
		// Remove common prefixes that Instagram uses
		const cleaned = response.replace(/^for\s*\(\s*;\s*;\s*\)\s*;/, '').trim();
		return cleaned;
	}

	private parseJson(jsonData: Record<string, any>): LinkEntry['details'] {
		// Extract from GraphQL structure
		const shortcodeMedia = jsonData.graphql?.shortcode_media;
		if (!shortcodeMedia) {
			console.log('No shortcode_media found in GraphQL response');
			return this.getFallback();
		}

		// Extract caption from edge_media_to_caption
		const caption = shortcodeMedia.edge_media_to_caption?.edges?.[0]?.node?.text || '';

		// Extract accessibility caption from sidecar if available
		let accessibilityCaption = '';
		if (shortcodeMedia.edge_sidecar_to_children?.edges?.[0]?.node?.accessibility_caption) {
			accessibilityCaption = shortcodeMedia.edge_sidecar_to_children.edges[0].node.accessibility_caption;
		} else {
			// Fallback to main media accessibility caption
			accessibilityCaption = shortcodeMedia.accessibility_caption || '';
		}

		// Extract timestamp and convert to date
		const timestamp = shortcodeMedia.taken_at_timestamp;
		const eventDate = timestamp ? new Date(timestamp * 1000) : null;

		// Try to find time patterns in caption
		const timeMatch = caption.match(/(\d{1,2}:\d{2}\s*[AP]M)/i);

		// Extract location from shortcode_media
		const location = shortcodeMedia.location?.name || this.extractLocation(caption);

		// Extract username from owner
		const username = shortcodeMedia.owner?.username;

		return {
			title: this.extractTitle(caption, accessibilityCaption),
			date: eventDate?.toISOString().split('T')[0] || this.extractDateFromText(caption) || 'Date TBD',
			time: timeMatch ? timeMatch[0].toUpperCase() : 'No specific time',
			location: location || 'Location TBD',
			description: this.cleanDescription(caption),
			price: this.extractPrice(caption),
			organizer: username ? `@${username}` : 'Organizer not specified',
		};
	}

	private getFallback(): LinkEntry['details'] {
		return {
			title: 'Instagram Event',
			date: 'Date TBD',
			time: 'No specific time',
			location: 'Location TBD',
			description: 'No description available',
			price: 'Price not specified',
			organizer: 'Organizer not specified',
		};
	}

	private parseHtml(html: string): LinkEntry['details'] {
		// First try to extract data from meta tags
		const metaData = this.extractMetaData(html);

		// Then try to extract from JSON-LD
		const structuredData = this.extractStructuredData(html);

		// Finally try to extract from embedded data
		const embeddedData = this.extractEmbeddedData(html);

		// Combine all data sources with priority
		const caption = metaData.description || embeddedData.caption || '';
		const title = metaData.title || structuredData?.headline || '';
		const timestamp = embeddedData.timestamp || metaData.timestamp;
		const eventDate = timestamp ? new Date(timestamp * 1000) : null;
		const timeMatch = caption.match(/(\d{1,2}:\d{2}\s*[AP]M)/i);
		const username = metaData.author || embeddedData.username || '';
		const location = structuredData?.location?.name || this.extractLocation(caption);

		// Extract date from text if no timestamp found
		const dateFromText = !eventDate ? this.extractDateFromText(caption) : null;

		return {
			title: this.extractTitle(title || caption, metaData.imageAlt || ''),
			date: eventDate?.toISOString().split('T')[0] || dateFromText || 'Date TBD',
			time: timeMatch ? timeMatch[0].toUpperCase() : 'No specific time',
			location: location || 'Location TBD',
			description: this.cleanDescription(caption),
			price: this.extractPrice(caption),
			organizer: username ? `@${username}` : 'Organizer not specified',
		};
	}

	private extractMetaData(html: string): {
		title?: string;
		description?: string;
		author?: string;
		imageAlt?: string;
		timestamp?: number;
	} {
		const data: Record<string, string> = {};
		const metaTags = [
			{ property: 'og:title', key: 'title' },
			{ property: 'og:description', key: 'description' },
			{ property: 'article:author', key: 'author' },
			{ property: 'og:image:alt', key: 'imageAlt' },
			{ name: 'description', key: 'description' },
			{ name: 'author', key: 'author' },
		];

		for (const tag of metaTags) {
			if (tag.property) {
				const value = this.extractFromHtml(html, `meta[property="${tag.property}"]`, 'content');
				if (value) data[tag.key] = value;
			}
			if (tag.name) {
				const value = this.extractFromHtml(html, `meta[name="${tag.name}"]`, 'content');
				if (value) data[tag.key] = value;
			}
		}

		// Clean up title
		if (data.title) {
			data.title = data.title.split(' on Instagram')[0].trim();
		}

		// Try to extract timestamp from meta tags
		const publishedTime = this.extractFromHtml(html, 'meta[property="article:published_time"]', 'content');
		if (publishedTime) {
			const timestamp = new Date(publishedTime).getTime() / 1000;
			if (!isNaN(timestamp)) {
				return { ...data, timestamp };
			}
		}

		return data;
	}

	private extractEmbeddedData(html: string): {
		caption?: string;
		username?: string;
		timestamp?: number;
	} {
		try {
			// Look for embedded JSON data
			const dataMatch = html.match(/<script type="text\/javascript">window\._sharedData\s*=\s*({.+?});<\/script>/);
			if (dataMatch) {
				const data = JSON.parse(dataMatch[1]);
				const media = data?.entry_data?.PostPage?.[0]?.graphql?.shortcode_media;
				if (media) {
					return {
						caption: media.edge_media_to_caption?.edges?.[0]?.node?.text,
						username: media.owner?.username,
						timestamp: media.taken_at_timestamp,
					};
				}
			}

			// Try alternative data format
			const altDataMatch = html.match(/"media":\s*({.+?})\s*,\s*"logging_page_id"/);
			if (altDataMatch) {
				const media = JSON.parse(altDataMatch[1]);
				return {
					caption: media.caption?.text,
					username: media.user?.username,
					timestamp: media.created_time,
				};
			}
		} catch (e) {
			// Ignore parsing errors
		}
		return {};
	}

	private extractDateFromText(text: string): string | null {
		// Enhanced date patterns
		const patterns = [
			// MM/DD/YYYY or MM/DD/YY
			/(?:on|date:?)\s*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/i,
			// Month DD, YYYY
			/(?:on|date:?)\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*\d{1,2}(?:st|nd|rd|th)?\s*(?:,?\s*\d{4})?/i,
			// YYYY-MM-DD
			/\d{4}-\d{2}-\d{2}/,
			// DD Month YYYY
			/\d{1,2}(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4}/i,
			// Next/This Day
			/(?:this|next)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i,
			// Tomorrow/Tonight
			/\b(?:tomorrow|tonight)\b/i,
		];

		for (const pattern of patterns) {
			const match = text.match(pattern);
			if (match) {
				try {
					let date: Date;
					if (match[0].toLowerCase().includes('tomorrow')) {
						date = new Date();
						date.setDate(date.getDate() + 1);
					} else if (match[0].toLowerCase().includes('tonight')) {
						date = new Date();
					} else if (match[0].toLowerCase().includes('next') || match[0].toLowerCase().includes('this')) {
						date = this.getNextDayOfWeek(match[1]);
					} else {
						date = new Date(match[1]);
					}

					if (!isNaN(date.getTime())) {
						return date.toISOString().split('T')[0];
					}
				} catch (e) {
					// Continue to next pattern
				}
			}
		}
		return null;
	}

	private getNextDayOfWeek(day: string): Date {
		const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
		const today = new Date();
		const targetDay = days.indexOf(day.toLowerCase());

		if (targetDay !== -1) {
			const todayDay = today.getDay();
			let daysUntilTarget = targetDay - todayDay;
			if (daysUntilTarget <= 0) daysUntilTarget += 7;

			const nextDate = new Date();
			nextDate.setDate(today.getDate() + daysUntilTarget);
			return nextDate;
		}
		throw new Error('Invalid day');
	}

	private extractStructuredData(html: string): any {
		try {
			const jsonLdMatch = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
			if (jsonLdMatch) {
				return JSON.parse(jsonLdMatch[1]);
			}
		} catch (e) {
			// Ignore parsing errors
		}
		return null;
	}

	private extractFromHtml(html: string, selector: string, attribute: string): string | null {
		const match = html.match(new RegExp(`<${selector.split('[')[0]}[^>]*${selector.split('[')[1]}[^>]*${attribute}="([^"]*)"`, 'i'));
		return match ? match[1] : null;
	}

	private extractTitle(caption: string, altText: string): string {
		const firstLine = caption.split('\n')[0];
		if (firstLine.length > 10 && firstLine.length < 50) return firstLine;
		if (altText) return altText.split('.').slice(0, 2).join(' ');
		return 'Instagram Event';
	}

	private extractLocation(caption: string): string {
		const locationMatch = caption.match(/📍([^\n]+)/) || caption.match(/Location: ([^\n]+)/i);
		return locationMatch?.[1]?.trim() || 'Location TBD';
	}

	private extractPrice(caption: string): string {
		const priceMatch = caption.match(/(?:Price|Cost):?\s*([$\d\-–]+)/i);
		return priceMatch?.[1] || 'Price not specified';
	}

	private cleanDescription(caption: string): string {
		return caption.split('\n').slice(1).join(' ').replace(/#\w+/g, '').substring(0, 200);
	}

	private extractOrganizer(postData: any): string {
		return postData?.owner?.username ? `@${postData.owner.username}` : 'Organizer not specified';
	}
}
