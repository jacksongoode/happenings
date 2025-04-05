import { KVNamespace } from '@cloudflare/workers-types';
import { decodeHTML } from 'entities';
import { InstagramParser } from './parsers/instagram';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import isToday from 'dayjs/plugin/isToday';
import isBetween from 'dayjs/plugin/isBetween';
import { ParserRegistry } from './parsers';

// Initialize Day.js plugins
dayjs.extend(customParseFormat);
dayjs.extend(localizedFormat);
dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isToday);
dayjs.extend(isBetween);

export interface DateInfo {
	type: 'single' | 'range' | 'series';
	start: string;
	end?: string;
	dates?: string[];
}

export interface TimeInfo {
	type: 'single' | 'range' | 'multiple';
	start: string;
	end?: string;
	times?: string[];
}

export class EventParserService {
	constructor(
		private apiKey: string,
		private kv: KVNamespace,
	) {
		if (!this.apiKey) {
			console.error('Missing GROQ API key');
		}
	}

	/**
	 * Parse time information into a standardized format
	 * @param timeInfo - Time information as TimeInfo object or string
	 * @returns Formatted time string
	 */
	private parseTime(timeInfo: TimeInfo | string | object): string {
		// If there's no time info at all, return a simple message
		if (!timeInfo) return 'No specific time';

		// Handle string format directly
		if (typeof timeInfo === 'string') {
			return this.formatTimeString(timeInfo);
		}

		// Handle structured time format (checking for expected properties)
		if (typeof timeInfo === 'object' && timeInfo !== null) {
			// Check if it conforms to TimeInfo structure before accessing type
			if ('type' in timeInfo && typeof timeInfo.type === 'string') {
				switch (timeInfo.type) {
					case 'single':
						// Ensure start exists and is a string
						return 'start' in timeInfo && typeof timeInfo.start === 'string' ? this.formatTimeString(timeInfo.start) : 'No specific time';

					case 'range':
						const startStr = 'start' in timeInfo && typeof timeInfo.start === 'string' ? timeInfo.start : null;
						const endStr = 'end' in timeInfo && typeof timeInfo.end === 'string' ? timeInfo.end : null;

						if (!startStr && !endStr) return 'No specific time';

						// If start has a hyphen, it might already be a range
						if (startStr && startStr.includes('-') && !endStr) {
							return this.formatTimeString(startStr);
						}

						const start = startStr ? this.formatTimeString(startStr) : null;
						const end = endStr ? this.formatTimeString(endStr) : null;

						if (!start) return end || 'No specific time';
						if (!end) return start;

						return `${start} - ${end}`;

					case 'multiple':
						// Ensure times exists and is an array of strings
						const times = ('times' in timeInfo && Array.isArray(timeInfo.times) ? timeInfo.times : [])
							.filter((t): t is string => typeof t === 'string' && t.trim() !== '')
							.map((t) => this.formatTimeString(t))
							.filter((t) => t !== 'No specific time');

						return times.length ? (times.length === 1 ? times[0] : times.join(', ')) : 'No specific time';

					default:
						return 'No specific time';
				}
			} else if ('start' in timeInfo && typeof timeInfo.start === 'string' && timeInfo.start === '') {
				// Handle specific case where AI returns { type: 'single', start: '', end: '' }
				return 'No specific time';
			}
		}

		// Fallback if input is an unexpected object type or structure
		return 'No specific time';
	}

	/**
	 * Format a time string - handles both single times and ranges
	 * @param timeStr - Time string to format
	 */
	private formatTimeString(timeStr: string): string {
		if (!timeStr || !timeStr.trim()) return 'No specific time';

		// If it's a range, split and format each part separately
		if (timeStr.includes('-')) {
			const parts = timeStr.split('-').map((part) => part.trim());
			const formattedParts = parts.map((part) => this.formatSingleTimeString(part));
			return formattedParts.join(' - ');
		}

		// Single time
		return this.formatSingleTimeString(timeStr);
	}

	/**
	 * Format a single time string (not a range)
	 * @param timeStr - Individual time string to format
	 */
	private formatSingleTimeString(timeStr: string): string {
		if (!timeStr || !timeStr.trim()) return 'No specific time';

		// Extract timezone if present (to preserve it in output)
		let timezone = '';
		const timezoneMatch = timeStr.match(/\b([A-Z]{2,5})\b/);
		if (timezoneMatch && timezoneMatch[1] !== 'AM' && timezoneMatch[1] !== 'PM') {
			timezone = ` ${timezoneMatch[1]}`;
		}

		// Clean the string to just focus on the time part
		let cleaned = timeStr
			.replace(/\./g, '')
			.trim()
			.replace(/\b([A-Z]{2,5})\b/g, (match) => (match === 'AM' || match === 'PM' ? match : ''))
			.trim();

		// Extract the time components using regex
		const timeRegex = /(\d{1,2})(?::(\d{2}))?(?:\s*([aApP][mM]))?/;
		const match = cleaned.match(timeRegex);

		if (!match) return 'No specific time';

		// Parse the hour and minute
		const hours = parseInt(match[1], 10);
		const minutes = match[2] ? parseInt(match[2], 10) : 0;

		// Determine if it's AM or PM
		const hasExplicitPeriod = /\b[aApP][mM]\b/.test(cleaned);
		const isPM = hasExplicitPeriod ? /\b[pP][mM]\b/.test(cleaned) : hours >= 1 && hours < 12;

		// Create a dayjs object with the correct hours and minutes
		const time = dayjs()
			.hour(isPM && hours < 12 ? hours + 12 : hours === 12 && !isPM ? 0 : hours)
			.minute(minutes)
			.second(0);

		// Always format with AM/PM indicator
		return time.format('hh:mm A') + timezone;
	}

	/**
	 * Clean HTML text for processing - removes scripts, styles, and HTML tags
	 */
	private cleanHtml(html: string): string {
		return html
			.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
			.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
			.replace(/<[^>]+>/g, ' ')
			.replace(/<!--.*?-->/gs, '')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 30000);
	}

	/**
	 * Extract metadata from HTML including Open Graph tags
	 */
	private extractMetadata(html: string): { [key: string]: string } {
		const metadata: { [key: string]: string } = {};

		// Extract Open Graph image first
		const ogImageMatch = html.match(/<meta\s+property="og:image"\s+content="([^"]*)"/i);
		if (ogImageMatch?.[1]) {
			metadata.image = ogImageMatch[1];
		}

		// If no OG image, try extracting from JSON-LD
		if (!metadata.image) {
			const jsonLdMatch = html.match(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
			if (jsonLdMatch?.[1]) {
				try {
					const jsonContent = JSON.parse(jsonLdMatch[1]);

					// Slightly more concise helper
					const getImageUrl = (imageInfo: any): string | undefined => {
						if (typeof imageInfo === 'string') return imageInfo;
						const img = Array.isArray(imageInfo) ? imageInfo[0] : imageInfo;
						if (typeof img === 'string') return img;
						if (typeof img === 'object' && img !== null) {
							return img.url || img.contentUrl || img['@id'];
						}
						return undefined;
					};

					// Check potential sources: root object, then first @graph element (if it exists)
					const potentialSources = [jsonContent, jsonContent['@graph']?.[0]].filter(Boolean);

					for (const source of potentialSources) {
						const foundImage = getImageUrl(source?.image);
						if (foundImage) {
							metadata.image = foundImage;
							break; // Found the first one, stop checking
						}
					}

				} catch (e) {
					console.warn('Failed to parse JSON-LD script content:', e);
				}
			}
		}

		// Extract Open Graph title
		const ogTitleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i);
		if (ogTitleMatch?.[1]) {
			metadata.title = ogTitleMatch[1];
		}

		// Extract Open Graph description
		const ogDescMatch = html.match(/<meta\s+property="og:description"\s+content="([^"]*)"/i);
		if (ogDescMatch?.[1]) {
			metadata.description = ogDescMatch[1];
		}

		return metadata;
	}

	/**
	 * Main method to fetch and parse event details from a URL
	 * @param url - URL of the event to parse
	 * @returns Parsed event details
	 */
	async parseEventDetails(url: string) {
		if (!this.apiKey) {
			console.error('No API key available');
			return this.getFallback();
		}

		const decodedUrl = decodeURIComponent(url);
		const cacheKey = `analysis:${decodedUrl}`;

		// Declare image variable outside the try block
		let image: string | null = null;

		try {
			const cached = await this.kv.get(cacheKey);
			if (cached) {
				const parsedCache = JSON.parse(cached);
				// Also invalidate cache if the image is missing
				if (!parsedCache.title || !parsedCache.date || !parsedCache.image) {
					await this.kv.delete(cacheKey);
				} else {
					return parsedCache;
				}
			}

			let initialContent: string | Record<string, any> = '';
			let contentType: 'json' | 'html' = 'html';

			// Check for custom parser first
			const parser = ParserRegistry.getParser(decodedUrl);
			if (parser) {
				try {
					// Use the parser's fetch method if it's an Instagram parser
					if (parser instanceof InstagramParser) {
						const result = await parser.fetchContent(decodedUrl);
						initialContent = result.content;
						contentType = result.type;
					}
				} catch (error) {
					console.error('Parser fetch failed:', error);
				}
			}

			// If we haven't gotten content yet, try regular fetch
			if (!initialContent) {
				const response = await fetch(decodedUrl, {
					headers: {
						'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
						Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
						'Accept-Language': 'en-US,en;q=0.5',
					},
				});

				if (!response.ok) {
					console.error(`Fetch failed for ${url}: ${response.status}`);
					return this.getFallback();
				}

				initialContent = await response.text();
				contentType = 'html';
			}

			// Pre-process content for AI
			let contentForAI: string;
			// image is declared outside now, assign here
			image = null;

			if (contentType === 'html') {
				// Extract metadata first
				const metadata = this.extractMetadata(initialContent as string);
				image = metadata.image || null;

				// Clean HTML for AI processing
				contentForAI = this.cleanHtml(initialContent as string);
			} else if (parser instanceof InstagramParser) {
				// Parse the Instagram URL to get structured details
				const details = await parser.parseURL(url);
				image = details?.image || null;

				// Construct the input for the AI using the parsed details
				const aiInput = {
					_type: 'instagram',
					caption: details?.description || '',
					accessibility_caption: details?.accessibility_caption || '',
					image: details?.image,
					hashtags: details?.hashtags || [],
					mentions: details?.mentions || [],
					user: details?.user?.username,
				};
				contentForAI = JSON.stringify(aiInput, null, 2);
			} else {
				contentForAI = this.cleanHtml(typeof initialContent === 'string' ? initialContent : JSON.stringify(initialContent));
				// image remains null if not html or instagram
			}

			const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${this.apiKey}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({
					// model: 'llama-3.1-8b-instant',
					model: 'llama-3.3-70b-versatile',
					messages: [
						{
							role: 'system',
							content: `You are a precise event detail extractor. Extract event information for each field, format with consistent and clear text, and return it in this exact JSON structure:

{
  "title": string, // Clear, short, and comprehensive title of the event as a whole - avoid being too specific
  "date": {
    "type": "single" | "range" | "series",
    "start": string, // YYYY-MM-DD format for a specific date
    "end"?: string, // Same format for end date
    "dates"?: string[] // Array of multiple dates
  },
  "time": {
    "type": "single" | "range" | "multiple",
    "start": string, // Time in 12H format with AM/PM, like "7:30 PM"
    "end"?: string, // Same format as start
    "times"?: string[] // Array of times
  },
  "location": string, // Formatted physical address, venue or digital location/link
  "is_physical_location": boolean, // true if 'location' is a specific, mappable physical address (street address, venue name + city, etc.), false otherwise (e.g., online, room number like 'AF 206B', 'TBD', general area like 'Downtown').
  "description": string, // Brief event description, make sure it is well formatted and brief
  "accessibility_caption": string, // For image descriptions, especially from social media posts
  "price": string, // Price information including any fees
  "organizer": string, // Event host/organization
}

Important Date Rules:
1. ALWAYS use full numerical YYYY-MM-DD format for dates.
2. For future dates without a year, use the current year (${new Date().getFullYear()}) If the date has already passed this year, assume next year.
3. If a date is a range, use "range" type with "start" and "end" properties.
4. If multiple specific dates, use "series" type with an array of dates.

Time Handling Rules:
1. Always preserve explicit timezone abbreviations (e.g PST, EST).
2. If no timezone specified, assume ${Intl.DateTimeFormat().resolvedOptions().timeZone}.
3. Convert all times to 12-hour format with AM/PM.
4. Only use "range" time type for a single time range (e.g. "2:00 PM - 5:00 PM").
5. Only use "multiple" time type when there are truly multiple distinct times.
6. If time is unknown or not specified, return null or an empty string for the time value rather than guessing.

Location Rules:
1. Set 'is_physical_location' to true ONLY if the location is a specific, physical place that can be put on a map (e.g., street address, specific venue name with city).
2. Set 'is_physical_location' to false for online events, room numbers (like 'Room 101', 'Building C'), general areas ('Downtown Berkeley'), or if the location is unknown/TBD.

For Instagram Posts:
1. Use description/caption AND the accessibility caption for the event details.
`,
						},
						{
							role: 'user',
							content: contentForAI,
						},
					],
					temperature: 0.1,
					response_format: { type: 'json_object' },
				}),
			});

			if (!groqResponse.ok) {
				const errorText = await groqResponse.text();
				console.error('Groq API error:', errorText);
				return this.getFallback(image);
			}

			const result = (await groqResponse.json()) as Record<string, any>;

			const text = result.choices?.[0]?.message?.content;
			console.log('Raw AI Response Text:', text);
			if (!text) {
				console.error('No content in Groq response');
				return this.getFallback(image);
			}

			const details = this.parseResponse(text, image);

			if (!details.title || !details.date) {
				console.error('Missing required fields after parsing');
				return this.getFallback(image);
			}

			console.log('Details:', details);

			await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 });
			return details;
		} catch (error) {
			console.error('Parse error:', error);
			// image is now accessible here
			return this.getFallback(image);
		}
	}

	/**
	 * Parse AI response and format it for display
	 */
	private parseResponse(text: string, image: string | null) {
		try {
			const data = JSON.parse(this.decodeAllEscapes(text));
			console.log('Parsed AI Data:', data);
			this.cleanAllTextFields(data);

			// Get the start date for sorting/display
			let displayDate = 'Date TBD';
			let sortDateTime = '9999-12-31';

			if (data.date?.start) {
				const startDate = dayjs(data.date.start);
				const endDate = data.date.end ? dayjs(data.date.end) : null;

				displayDate = startDate.format('ddd, MMM D, YYYY');
				if (endDate && !startDate.isSame(endDate, 'day')) {
					displayDate += ` - ${endDate.format('ddd, MMM D, YYYY')}`;
				}
				sortDateTime = startDate.format('YYYY-MM-DD');
			} else if (data.date?.dates?.[0]) {
				const firstDate = dayjs(data.date.dates[0]);
				displayDate = firstDate.format('ddd, MMM D, YYYY');
				sortDateTime = firstDate.format('YYYY-MM-DD');
			}

			let timeForSort: string | null = null;
			if (data.time) {
				if (typeof data.time === 'string') {
					timeForSort = data.time;
				} else if (typeof data.time === 'object') {
					if (data.time.start && typeof data.time.start === 'string') {
						timeForSort = data.time.start;
					} else if (Array.isArray(data.time.times) && data.time.times[0] && typeof data.time.times[0] === 'string') {
						timeForSort = data.time.times[0];
					}
				}
			}

			// Add time to sortDateTime if a valid string was found
			sortDateTime +=
				timeForSort && timeForSort !== 'No specific time' && dayjs(timeForSort, timeForSort.includes('M') ? 'hh:mm A' : 'HH:mm').isValid()
					? `T${dayjs(timeForSort, timeForSort.includes('M') ? 'hh:mm A' : 'HH:mm').format('HH:mm:ss')}`
					: 'T00:00:00';

			// Process time with our simplified approach
			const formattedTime = this.parseTime(data.time || 'No specific time');

			// Generate map link if location is available and AI determined it's physical
			const location = data.location || 'Location Unknown';
			const isPhysical = data.is_physical_location === true;
			const mapLink = location && isPhysical ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}` : null;

			return {
				title: data.title || 'Untitled Event',
				date: displayDate,
				sortDateTime,
				time: formattedTime,
				location,
				mapLink,
				description: data.description || 'No description available',
				accessibility_caption: data.accessibility_caption || '',
				price: data.price || 'Price not specified',
				organizer: data.organizer || 'Organizer not specified',
				image: image || this.extractImageUrl(text),
			};
		} catch (error) {
			console.error('Error during parseResponse processing:', error);
			return {
				...this.getFallback(image),
				sortDateTime: '9999-12-31T23:59:59',
			};
		}
	}

	/**
	 * Recursively clean all string fields in an object
	 */
	private cleanAllTextFields(obj: any): void {
		if (!obj || typeof obj !== 'object') return;

		// Process all properties of the object
		for (const key in obj) {
			if (Object.prototype.hasOwnProperty.call(obj, key)) {
				const value = obj[key];

				// Clean string values
				if (typeof value === 'string') {
					obj[key] = this.decodeAllEscapes(value);
				}
				// Recursively process objects and arrays
				else if (typeof value === 'object' && value !== null) {
					this.cleanAllTextFields(value);
				}
			}
		}
	}

	/**
	 * Decode all types of escape sequences in text
	 */
	private decodeAllEscapes(text: string): string {
		if (!text) return text;

		try {
			// Step 1: Handle JavaScript unicode escapes
			let decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => {
				return String.fromCodePoint(parseInt(hex, 16));
			});

			// Step 2: Use entities package for comprehensive decoding
			decoded = decodeHTML(decoded);

			// Step 3: Try URI component decoding for percent-encoded characters
			try {
				// Only attempt decodeURIComponent if it contains URI encoded patterns
				if (/%[0-9A-F]{2}/i.test(decoded)) {
					decoded = decodeURIComponent(decoded);
				}
			} catch (e) {
				// Ignore decodeURIComponent errors - keep the partially decoded string
			}

			// Step 4: Final cleanup - normalize whitespace
			decoded = decoded.replace(/\s+/g, ' ').trim();

			return decoded;
		} catch (e) {
			console.error('Error decoding text:', e);
			return text; // Return original if decoding fails
		}
	}

	/**
	 * Public method for testing text decoding functionality
	 */
	testDecodeText(text: string): string {
		return this.decodeAllEscapes(text);
	}

	/**
	 * Get default fallback values when parsing fails
	 */
	private getFallback(image: string | null = null) {
		return {
			title: 'Unable to Parse Event',
			date: 'Date TBD',
			time: 'No specific time',
			location: 'Location Unknown',
			description: 'No description available',
			price: 'Price not specified',
			organizer: 'Organizer not specified',
			image: image || null,
			accessibility_caption: '',
		};
	}

	/**
	 * Check if a time string is valid
	 */
	private isValidTime(timeStr: string): boolean {
		if (!timeStr || timeStr === 'No specific time') return false;

		// Remove timezone if present
		const withoutTimezone = timeStr.replace(/\b[A-Z]{2,5}\b/g, '').trim();

		// For ranges, check each part
		if (timeStr.includes('-')) {
			return timeStr
				.split('-')
				.map((part) => part.trim())
				.some((part) => dayjs(part, ['h:mm A', 'hh:mm A', 'h A', 'HH:mm']).isValid());
		}

		// For comma-separated list, check any part
		if (timeStr.includes(',')) {
			return timeStr
				.split(',')
				.map((part) => part.trim())
				.some((part) => this.isValidTime(part));
		}

		// For single time
		return dayjs(withoutTimezone, ['h:mm A', 'hh:mm A', 'h A', 'HH:mm']).isValid();
	}

	/**
	 * Extract image URL from AI response text
	 */
	private extractImageUrl(text: string): string | null {
		// Check for direct image property
		const imageMatch = text.match(/"image":\\s*"([^"]*)"/);
		if (imageMatch && imageMatch[1]) {
			return imageMatch[1];
		}

		// Check if this might be Instagram data with a nested media object
		const originalText = text.replace(/\\\\"/g, '"'); // Fix potential escaping issues
		const mediaMatch = originalText.match(/"media":\\s*\\[\\s*{\\s*"type":\\s*"[^"]*",\\s*"url":\\s*"([^"]*)"/);
		if (mediaMatch && mediaMatch[1]) {
			return mediaMatch[1];
		}

		return null;
	}
}
