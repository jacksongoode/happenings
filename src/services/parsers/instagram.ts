import { LinkEntry } from '../../../common/types';
import { decodeAllEscapes } from '../../utils/string-utils';

/**
 * Implements the Parser interface for extracting data from Instagram posts.
 * Handles fetching content with appropriate headers and parsing HTML/JSON structures.
 */
export class InstagramParser {
	private readonly headers = {
		'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
		Accept: 'text/html,application/json,application/xhtml+xml;q=0.9,image/webp,*/*;q=0.8',
		'Accept-Language': 'en-US,en;q=0.5',
		'Accept-Encoding': 'gzip, deflate, br',
		Connection: 'keep-alive',
		'Cache-Control': 'no-cache',
	};

	/**
	 * Fetches content from the given Instagram URL.
	 * It tries fetching with a mobile user-agent first, then falls back to a desktop user-agent.
	 * It also attempts to extract structured JSON data and OpenGraph data.
	 * If structured data extraction is successful, it returns the combined JSON content.
	 * Otherwise, it returns the full HTML content.
	 * @param url The URL of the Instagram post to fetch.
	 * @returns A promise that resolves to an object containing the fetched content and its type ('json' or 'html').
	 */
	async fetchContent(url: string): Promise<{ content: string | Record<string, any>; type: 'json' | 'html' }> {
		let response: Response;

		try {
			response = await this.requestWithBackoff(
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

			if (!response.ok) {
				response = await this.requestWithBackoff(url, { headers: this.headers }, 2);
				if (!response.ok) {
					console.error(`[InstagramParser] All fetch attempts failed for ${url}. Status: ${response.status}`);
					throw new Error(`Failed to fetch from Instagram after retries. Status: ${response.status}`);
				}
			}

			const responseForHtmlRewriter = response.clone();
			const responseForText = response.clone();

			const fullHtmlText = await responseForText.text();
			const extractedDataFromRewriter = await this.extractDataWithHtmlRewriter(responseForHtmlRewriter);

			const regexJsonData = this.extractJsonData(fullHtmlText);
			const regexAccessibilityCaption = this.extractAccessibilityCaption(fullHtmlText, regexJsonData || extractedDataFromRewriter.jsonData);
			const regexPostCaption = this.extractPostCaption(fullHtmlText);
			const regexOgData = this.extractOpenGraphData(fullHtmlText);

			const finalJsonData = extractedDataFromRewriter.jsonData || regexJsonData;
			const finalOgData = Object.keys(extractedDataFromRewriter.ogData).length > 0 ? extractedDataFromRewriter.ogData : regexOgData;
			const finalAccessibilityCaption = extractedDataFromRewriter.accessibilityCaption || regexAccessibilityCaption;
			const finalPostCaption = extractedDataFromRewriter.postCaption || regexPostCaption;

			const combinedContent: Record<string, any> = {
				...(finalJsonData || {}),
				og_data: finalOgData,
				direct_accessibility_caption: finalAccessibilityCaption,
				post_caption: finalPostCaption,
				extracted_from: 'htmlrewriter_and_regex',
			};

			if (
				Object.keys(combinedContent).some(
					(key) =>
						combinedContent[key] !== undefined &&
						combinedContent[key] !== null &&
						(typeof combinedContent[key] !== 'object' || Object.keys(combinedContent[key]).length > 0) &&
						key !== 'extracted_from',
				) ||
				(finalOgData && Object.keys(finalOgData).length > 0)
			) {
				return { content: combinedContent, type: 'json' };
			}

			return { content: fullHtmlText, type: 'html' };
		} catch (error) {
			console.error(`[InstagramParser] fetchContent error for ${url}:`, error);
			throw error instanceof Error ? error : new Error('Failed to fetch Instagram content');
		}
	}

	/**
	 * Extracts OpenGraph data, JSON-LD, and potential accessibility/post captions from an HTML response using HTMLRewriter.
	 * @param response The Response object to process.
	 * @returns A promise that resolves to an object containing extracted OpenGraph data, parsed JSON-LD, and captions.
	 */
	private async extractDataWithHtmlRewriter(response: Response): Promise<{
		ogData: Record<string, string>;
		jsonData: Record<string, any> | null;
		accessibilityCaption?: string;
		postCaption?: string;
	}> {
		const ogData: Record<string, string> = {};
		let jsonLdContent: string | null = null;
		let potentialCaptionText = '';

		const rewriter = new HTMLRewriter()
			.on('meta[property^="og:"]', {
				element: (el) => {
					const rawProperty = el.getAttribute('property');
					const content = el.getAttribute('content');
					if (typeof rawProperty === 'string' && content) {
						// Ensure rawProperty is a string before calling substring
						const propertyName = rawProperty.substring(3);
						ogData[propertyName] = decodeAllEscapes(content);
					}
				},
			})
			.on('script[type="application/ld+json"]', {
				text: (textChunk) => {
					jsonLdContent = (jsonLdContent || '') + textChunk.text;
				},
			})
			.on('main img[alt]', {
				element: (el) => {
					const alt = el.getAttribute('alt');
					if (alt && alt.length > 20) {
						potentialCaptionText = decodeAllEscapes(alt);
					}
				},
			});

		await rewriter.transform(response).text();

		let parsedJsonData: Record<string, any> | null = null;
		if (jsonLdContent) {
			try {
				parsedJsonData = JSON.parse(decodeAllEscapes(jsonLdContent));
			} catch (e) {
				console.warn(
					'[InstagramParser] HTMLRewriter: Failed to parse JSON-LD content. Content snippet:',
					jsonLdContent ? jsonLdContent.substring(0, 200) : 'null',
					e,
				);
			}
		}

		return {
			ogData,
			jsonData: parsedJsonData,
			accessibilityCaption: parsedJsonData?.accessibility_caption || potentialCaptionText || undefined,
		};
	}

	/**
	 * Makes an HTTP request with exponential backoff.
	 * @param url The URL to request.
	 * @param options The request options.
	 * @param retries The number of times to retry the request.
	 * @returns A promise that resolves to the Response object.
	 */
	private async requestWithBackoff(url: string, options: RequestInit, retries = 3): Promise<Response> {
		let lastError;
		let delay = 1000;
		for (let attempt = 0; attempt < retries; attempt++) {
			try {
				return await fetch(url, options);
			} catch (error) {
				lastError = error;
				console.warn(
					`[InstagramParser] requestWithBackoff: Attempt ${attempt + 1} for ${url} failed, retrying in ${delay}ms. Error:`,
					error,
				);
				await new Promise((resolve) => setTimeout(resolve, delay));
				delay *= 2;
			}
		}
		console.error(`[InstagramParser] requestWithBackoff: All retries failed for ${url}. Last error:`, lastError);
		throw lastError;
	}

	/**
	 * Extracts JSON data embedded in script tags within HTML content.
	 * It tries multiple common patterns for embedding JSON.
	 * @param html The HTML string to search for JSON data.
	 * @returns The parsed JSON object if found, otherwise null.
	 */
	private extractJsonData(html: string): Record<string, any> | null {
		const jsonPatterns = [
			/<script[^>]+type="application\/json"[^>]*>(.+?)<\/script>/s,
			/<script[^>]+type="application\/ld\+json"[^>]*>(.+?)<\/script>/s,
		];
		for (const pattern of jsonPatterns) {
			const match = html.match(pattern);
			if (match && match[1]) {
				try {
					return JSON.parse(decodeAllEscapes(match[1]));
				} catch (e) {
					// console.warn(`[InstagramParser] extractJsonData: Failed to parse JSON using pattern: ${pattern}`, e);
				}
			}
		}
		return null;
	}

	/**
	 * Extracts the accessibility caption from HTML content or a JSON object.
	 * It first checks the provided JSON data, then falls back to regex patterns on the HTML.
	 * @param html The HTML string to search.
	 * @param jsonData Optional JSON data to search first.
	 * @returns The accessibility caption if found, otherwise undefined.
	 */
	private extractAccessibilityCaption(html: string, jsonData?: Record<string, any> | null): string | undefined {
		if (jsonData) {
			const caption = this.findInObject(jsonData, 'accessibility_caption');
			if (caption) return decodeAllEscapes(caption);
		}
		const patterns = [/"accessibility_caption":"((?:\\"|[^"])*)"/, /<img[^>]*alt=["']([^"']{20,}?)["'][^>]*>/];
		for (const pattern of patterns) {
			const match = html.match(pattern);
			if (match && match[1]) return decodeAllEscapes(match[1]);
		}
		return undefined;
	}

	/**
	 * Extracts the post caption (often the main text content of the post) from HTML content.
	 * It uses regex patterns to find common ways captions are embedded.
	 * @param html The HTML string to search.
	 * @returns The post caption if found, otherwise undefined.
	 */
	private extractPostCaption(html: string): string | undefined {
		const patterns = [
			/<meta property="og:description" content="([^"]+?)"/i,
			/"edge_media_to_caption":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*{\s*"text":\s*"((?:\\"|[^"])*)"/i,
		];
		for (const pattern of patterns) {
			const match = html.match(pattern);
			if (match && match[1]) return decodeAllEscapes(match[1]);
		}
		return undefined;
	}

	/**
	 * Extracts OpenGraph (og:*) metadata from HTML content.
	 * @param html The HTML string to search.
	 * @returns An object containing OpenGraph key-value pairs, or undefined if none are found.
	 */
	private extractOpenGraphData(html: string): Record<string, string> | undefined {
		const ogData: Record<string, string> = {};
		const matches = Array.from(html.matchAll(/<meta\s+property="og:([^"]+)"\s+content="([^"]*)"/gi));
		for (const match of matches) {
			ogData[match[1]] = decodeAllEscapes(match[2]);
		}
		return Object.keys(ogData).length > 0 ? ogData : undefined;
	}

	/**
	 * Recursively searches for a key within a nested object or array and returns its string value.
	 * @param obj The object or array to search.
	 * @param key The key to search for.
	 * @returns The string value associated with the key if found, otherwise null.
	 */
	private findInObject(obj: any, key: string): string | null {
		if (!obj) return null;
		if (obj[key] && typeof obj[key] === 'string') return obj[key];
		if (Array.isArray(obj)) {
			for (const item of obj) {
				const result = this.findInObject(item, key);
				if (result) return result;
			}
		} else if (typeof obj === 'object') {
			for (const prop in obj) {
				if (obj.hasOwnProperty(prop)) {
					if (prop === key && typeof obj[prop] === 'string') return obj[prop];
					if (typeof obj[prop] === 'object') {
						const result = this.findInObject(obj[prop], key);
						if (result) return result;
					}
				}
			}
		}
		return null;
	}

	/**
	 * Extracts hashtags (e.g., #example) from a given text string.
	 * @param text The text to extract hashtags from.
	 * @returns An array of hashtags (without the # symbol).
	 */
	private extractHashtags(text: string): string[] {
		if (!text) return [];
		const hashtags = text.match(/#(\w+)/g) || [];
		return hashtags.map((tag) => tag.trim());
	}

	/**
	 * Extracts mentions (e.g., @username) from a given text string.
	 * @param text The text to extract mentions from.
	 * @returns An array of mentions (without the @ symbol).
	 */
	private extractMentions(text: string): string[] {
		if (!text) return [];
		const mentions = text.match(/@(\w+)/g) || [];
		return mentions.map((mention) => mention.trim());
	}

	/**
	 * Extracts an image URL from various possible locations within a data object or string.
	 * It checks common properties like 'image', 'og_data.image', 'display_url', etc.
	 * @param data The data object or string to search for an image URL.
	 * @returns The image URL if found, otherwise undefined.
	 */
	private extractImageUrl(data: any): string | undefined {
		if (!data) return undefined;
		if (typeof data === 'object' && data !== null) {
			if (data.image && typeof data.image === 'string') return data.image;
			if (data.og_data?.image && typeof data.og_data.image === 'string') return data.og_data.image;
			if (data.display_url && typeof data.display_url === 'string') return data.display_url;
			if (data.media?.[0]?.url && typeof data.media[0].url === 'string') return data.media[0].url;
			if (data.image_versions2?.candidates?.[0]?.url && typeof data.image_versions2.candidates[0].url === 'string')
				return data.image_versions2.candidates[0].url;
			if (data.graphql?.shortcode_media?.display_url && typeof data.graphql.shortcode_media.display_url === 'string')
				return data.graphql.shortcode_media.display_url;
		}
		if (typeof data === 'string') {
			const imageMatch = data.match(/https:\/\/scontent[^"'\s]+/);
			if (imageMatch) return imageMatch[0];
		}
		return undefined;
	}

	/**
	 * Parses an Instagram URL by first fetching its content and then processing it as JSON or HTML.
	 * @param url The Instagram URL to parse.
	 * @returns A promise that resolves to the parsed LinkEntry details.
	 */
	async parseURL(url: string): Promise<LinkEntry['details']> {
		const { content, type } = await this.fetchContent(url);
		return type === 'json' ? this.parseJson(content as Record<string, any>) : this.parseHtml(content as string);
	}

	/**
	 * Parses JSON data extracted from an Instagram post into LinkEntry details.
	 * @param data The JSON data object.
	 * @returns The parsed LinkEntry details.
	 */
	private parseJson(data: Record<string, any>): LinkEntry['details'] {
		const caption =
			data.post_caption ||
			data.direct_accessibility_caption ||
			this.findInObject(data, 'caption') ||
			data.edge_media_to_caption?.edges?.[0]?.node?.text ||
			'';
		const accessibilityCaption = data.direct_accessibility_caption || this.findInObject(data, 'accessibility_caption') || '';
		let imageUrl: string | undefined;
		if (data.og_data?.image) imageUrl = data.og_data.image;
		else imageUrl = this.extractImageUrl(data);
		const username = data.og_data?.site_name || this.findInObject(data, 'username') || data.owner?.username || data.user?.username || '';

		return {
			title: 'Instagram Post',
			description: caption || accessibilityCaption || '',
			accessibility_caption: accessibilityCaption,
			image: imageUrl,
			hashtags: this.extractHashtags(caption),
			mentions: this.extractMentions(caption),
			user: username ? { username } : undefined,
		};
	}

	/**
	 * Parses HTML content from an Instagram post into LinkEntry details.
	 * This is typically a fallback if structured JSON data is not available.
	 * @param html The HTML string.
	 * @returns The parsed LinkEntry details.
	 */
	private parseHtml(html: string): LinkEntry['details'] {
		const ogData = this.extractOpenGraphData(html);
		const postCaption = this.extractPostCaption(html);
		const accessibilityCaption = this.extractAccessibilityCaption(html, null);

		return {
			title: 'Instagram Post',
			description: postCaption || accessibilityCaption || '',
			accessibility_caption: accessibilityCaption || '',
			image: ogData?.image,
			hashtags: this.extractHashtags(postCaption || ''),
			mentions: this.extractMentions(postCaption || ''),
		};
	}

	/**
	 * Parses either a JSON string/object or an HTML string into LinkEntry details.
	 * It attempts to parse as JSON first, then falls back to HTML parsing.
	 * @param content The content to parse, can be a JSON string, a JSON object, or an HTML string.
	 * @returns The parsed LinkEntry details.
	 */
	parse(content: string | Record<string, any>): LinkEntry['details'] {
		if (typeof content === 'string') {
			try {
				const data = JSON.parse(content);
				return this.parseJson(data);
			} catch (e) {
				return this.parseHtml(content);
			}
		}
		return this.parseJson(JSON.parse(JSON.stringify(content)));
	}
}
