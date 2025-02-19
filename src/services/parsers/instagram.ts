import { LinkEntry } from '../links';
import { titleCase } from 'title-case';

export class InstagramParser {
	private readonly variations = [
		// First try: Standard API with __a=1&__d=dis
		{
			url: (u: URL) => {
				u.searchParams.set('__a', '1');
				u.searchParams.set('__d', 'dis');
				return u;
			},
		},
		// Second try: Original URL without params
		{
			url: (u: URL) => {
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

	formatForAI(data: string | Record<string, any>): string {
		// For JSON responses, send complete media data + HTML meta tags
		if (typeof data !== 'string') {
			const mediaData = data.graphql?.shortcode_media || data;
			return JSON.stringify(
				{
					_type: 'instagram',
					caption: this.getCaption(mediaData),
					accessibility: this.getAccessibility(mediaData),
					user: this.getUserInfo(mediaData),
					location: mediaData.location,
					timestamps: {
						taken_at: mediaData.taken_at_timestamp,
						uploaded_at: mediaData.upload_date,
					},
					media: this.getMediaInfo(mediaData),
					// raw_meta: data // Include full response for AI context
				},
				null,
				2,
			);
		}

		// For HTML responses, send cleaned content + extracted meta tags
		return this.cleanHtmlForAI(data);
	}

	private getCaption(media: any): string {
		const rawText = media.edge_media_to_caption?.edges?.[0]?.node?.text || media.accessibility_caption || '';
		return titleCase(rawText.toLowerCase());
	}

	private getAccessibility(media: any): string[] {
		const items = [];
		if (media.accessibility_caption) items.push(media.accessibility_caption);
		if (media.edge_sidecar_to_children?.edges) {
			items.push(...media.edge_sidecar_to_children.edges.map((e: any) => e.node.accessibility_caption));
		}
		return items.filter(Boolean);
	}

	private getUserInfo(media: any): Record<string, any> {
		return media.owner
			? {
					username: media.owner.username,
					full_name: media.owner.full_name,
					bio: media.owner.biography,
					followers: media.owner.edge_followed_by?.count,
				}
			: {};
	}

	private getMediaInfo(media: any): Record<string, any>[] {
		if (media.edge_sidecar_to_children) {
			return media.edge_sidecar_to_children.edges.map((e: any) => ({
				type: e.node.__typename,
				url: e.node.display_url,
				preview: e.node.display_url || e.node.thumbnail_src,
				video_url: e.node.video_url,
				dimensions: e.node.dimensions,
				accessibility: e.node.accessibility_caption,
			}));
		}
		return [
			{
				type: media.__typename,
				url: media.display_url,
				preview: media.display_url || media.thumbnail_src,
				video_url: media.video_url,
				dimensions: media.dimensions,
				accessibility: media.accessibility_caption,
			},
		];
	}

	private cleanHtmlForAI(html: string): string {
		// Log meta tags before cleaning
		const metaTags = {
			title: this.extractFromHtml(html, 'meta[property="og:title"]', 'content'),
			description: this.extractFromHtml(html, 'meta[property="og:description"]', 'content'),
			type: this.extractFromHtml(html, 'meta[property="og:type"]', 'content'),
			url: this.extractFromHtml(html, 'meta[property="og:url"]', 'content'),
			site_name: this.extractFromHtml(html, 'meta[property="og:site_name"]', 'content'),
		};

		console.debug('Instagram HTML Meta Tags:', metaTags);

		return html
			.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
			.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
			.replace(/<!--.*?-->/gs, '');
	}

	parse(data: string | Record<string, any>): LinkEntry['details'] {
		const basicDetails = {
			title: 'Instagram Post',
			date: '',
			time: '',
			location: '',
			organizer: '',
			description: '',
			price: '',
			thumbnail: '', // Keep default empty
		};

		try {
			const json = typeof data === 'string' ? JSON.parse(this.cleanJsonResponse(data)) : data;
			const media = json.graphql?.shortcode_media || {};

			return {
				...basicDetails,
				title: json.title || this.getCaption(media) || basicDetails.title,
				image: this.getMediaInfo(media)[0]?.url
					? `/api/proxy?url=${encodeURIComponent(this.getMediaInfo(media)[0].url)}`
					: basicDetails.thumbnail,
				date: this.parseAIDate(json.date) || (media.taken_at_timestamp ? new Date(media.taken_at_timestamp * 1000).toISOString() : ''),
				time: this.parseAITime(json.time) || '',
				location: json.location || media.location?.name || '',
				organizer: json.organizer || (media.owner?.username ? `@${media.owner.username}` : ''),
				description: json.description || this.getCaption(media)?.substring(0, 300) || '',
				price: json.price || '',
			};
		} catch (e) {
			console.error('Partial parsing error:', e);
			return basicDetails;
		}
	}

	private parseAIDate(dateData: any): string {
		try {
			if (!dateData) return '';

			if (dateData.type === 'single' && dateData.start) {
				const date = new Date(dateData.start);
				return isNaN(date.getTime()) ? '' : date.toISOString();
			}

			return '';
		} catch (e) {
			console.warn('Date parsing failed:', e);
			return '';
		}
	}

	private parseAITime(timeData: any): string {
		try {
			return timeData?.start || '';
		} catch (e) {
			console.warn('Failed to parse AI time:', timeData);
		}
		return '';
	}

	private cleanJsonResponse(response: string): string {
		// Remove common prefixes that Instagram uses
		const cleaned = response.replace(/^for\s*\(\s*;\s*;\s*\)\s*;/, '').trim();
		return cleaned;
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
