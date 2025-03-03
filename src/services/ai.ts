import { KVNamespace } from '@cloudflare/workers-types';
import { decode } from 'html-entities';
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

interface DateValidationResult {
	isValid: boolean;
	formattedDate: string | null;
	reason?: string;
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

	private invalidResult(reason: string): DateValidationResult {
		return {
			isValid: false,
			formattedDate: null,
			reason,
		};
	}

	private validateDateStructure(dateData: any): DateValidationResult {
		// If we have a simple string, parse it directly
		if (typeof dateData === 'string') {
			const parsed = dayjs(dateData);
			return parsed.isValid()
				? { isValid: true, formattedDate: parsed.format('ddd, MMM D, YYYY') }
				: this.invalidResult('Invalid date format');
		}

		// Handle structured date format
		if (dateData && typeof dateData === 'object') {
			// Handle single date
			if (dateData.type === 'single' && dateData.start) {
				const parsed = dayjs(dateData.start);
				return parsed.isValid()
					? { isValid: true, formattedDate: parsed.format('ddd, MMM D, YYYY') }
					: this.invalidResult('Invalid start date');
			}

			// Handle series of dates
			if (dateData.type === 'series' && Array.isArray(dateData.dates) && dateData.dates.length > 0) {
				const parsed = dayjs(dateData.dates[0]);
				return parsed.isValid()
					? { isValid: true, formattedDate: parsed.format('ddd, MMM D, YYYY') }
					: this.invalidResult('Invalid dates in series');
			}

			// Handle range
			if (dateData.type === 'range' && dateData.start) {
				const parsed = dayjs(dateData.start);
				if (!parsed.isValid()) return this.invalidResult('Invalid range start date');

				// If there's no end date or it's the same as start date, just return the start date
				if (!dateData.end || dateData.end === dateData.start) {
					return { isValid: true, formattedDate: parsed.format('ddd, MMM D, YYYY') };
				}

				// Check if dates are the same using dayjs comparison
				const endParsed = dayjs(dateData.end);
				if (!endParsed.isValid()) {
					return { isValid: true, formattedDate: parsed.format('ddd, MMM D, YYYY') };
				}

				// If dates are the same day, just return the start date
				if (parsed.isSame(endParsed, 'day')) {
					return { isValid: true, formattedDate: parsed.format('ddd, MMM D, YYYY') };
				}

				// Otherwise format as a range
				return {
					isValid: true,
					formattedDate: `${parsed.format('ddd, MMM D, YYYY')} - ${endParsed.format('ddd, MMM D, YYYY')}`
				};
			}
		}

		return this.invalidResult('Invalid date structure');
	}

	/**
	 * Parse date information into a standardized format
	 */
	private parseDate(dateInfo: DateInfo | string): string | null {
		if (!dateInfo) return null;

		// Handle string format directly
		if (typeof dateInfo === 'string') {
			const parsed = dayjs(dateInfo);
			return parsed.isValid() ? parsed.format('ddd, MMM D, YYYY') : null;
		}

		// Handle structured date format
		switch (dateInfo.type) {
			case 'single':
				const parsed = dayjs(dateInfo.start);
				return parsed.isValid() ? parsed.format('ddd, MMM D, YYYY') : null;

			case 'series':
				if (Array.isArray(dateInfo.dates) && dateInfo.dates.length > 0) {
					const firstDate = dayjs(dateInfo.dates[0]);
					return firstDate.isValid() ? firstDate.format('ddd, MMM D, YYYY') : null;
				}
				return null;

			case 'range':
				if (!dateInfo.start) return null;

				const startDate = dayjs(dateInfo.start);
				if (!startDate.isValid()) return null;

				// If there's no end date or the end date is the same as the start date,
				// just return the start date without the range format
				if (!dateInfo.end || dateInfo.end === dateInfo.start) {
					return startDate.format('ddd, MMM D, YYYY');
				}

				// Otherwise format as a range
				const endDate = dayjs(dateInfo.end);
				if (!endDate.isValid()) {
					return startDate.format('ddd, MMM D, YYYY');
				}

				// Check if dates are the same
				if (startDate.isSame(endDate, 'day')) {
					return startDate.format('ddd, MMM D, YYYY');
				}

				return `${startDate.format('ddd, MMM D, YYYY')} - ${endDate.format('ddd, MMM D, YYYY')}`;

			default:
				return null;
		}
	}

	/**
	 * Parse time information into a standardized format
	 */
	private parseTime(timeInfo: TimeInfo | string): string {
		// If there's no time info at all, return a simple message
		if (!timeInfo) return 'No specific time';

		// Handle string format directly
		if (typeof timeInfo === 'string') {
			return this.formatTimeString(timeInfo);
		}

		// Handle structured time format
		switch (timeInfo.type) {
			case 'single':
				return this.formatTimeString(timeInfo.start);

			case 'range':
				if (!timeInfo.start && !timeInfo.end) return 'No specific time';

				// If start has a hyphen, it might already be a range
				if (timeInfo.start && timeInfo.start.includes('-') && !timeInfo.end) {
					return this.formatTimeString(timeInfo.start);
				}

				const start = timeInfo.start ? this.formatTimeString(timeInfo.start) : null;
				const end = timeInfo.end ? this.formatTimeString(timeInfo.end) : null;

				if (!start) return end || 'No specific time';
				if (!end) return start;

				// For time ranges, make sure both start and end have AM/PM indicators
				// This ensures "2:00 PM - 6:00 PM" doesn't get reduced to "2:00 - 6:00 PM"
				return `${start} - ${end}`;

			case 'multiple':
				const times = (timeInfo.times || [])
					.filter(t => t && t.trim())
					.map(t => this.formatTimeString(t))
					.filter(t => t !== 'No specific time');

				return times.length ?
					(times.length === 1 ? times[0] : times.join(', ')) :
					'No specific time';

			default:
				return 'No specific time';
		}
	}

	/**
	 * Simple function to format a time string
	 */
	private formatTimeString(timeStr: string): string {
		if (!timeStr || !timeStr.trim()) return 'No specific time';

		// If it's a range, split and format each part separately
		if (timeStr.includes('-')) {
			const parts = timeStr.split('-').map(part => part.trim());

			// Format each part of the range
			const formattedParts = parts.map(part => this.formatSingleTimeString(part));

			// Always show period (AM/PM) for both start and end times
			return formattedParts.join(' - ');
		}

		// Single time
		return this.formatSingleTimeString(timeStr);
	}

	/**
	 * Format a single time string (not a range)
	 */
	private formatSingleTimeString(timeStr: string): string {
		if (!timeStr || !timeStr.trim()) return 'No specific time';

		// Extract timezone if present (to preserve it in output)
		let timezone = '';
		const timezoneMatch = timeStr.match(/\b([A-Z]{2,5})\b/);
		if (timezoneMatch) {
			// Only treat it as a timezone if it's not AM or PM
			if (timezoneMatch[1] !== 'AM' && timezoneMatch[1] !== 'PM') {
				timezone = ` ${timezoneMatch[1]}`;
			}
		}

		// Clean the string to just focus on the time part
		let cleaned = timeStr.replace(/\./g, '').trim();

		// Remove timezone abbreviations but preserve AM/PM
		cleaned = cleaned.replace(/\b([A-Z]{2,5})\b/g, (match) => {
			return (match === 'AM' || match === 'PM') ? match : '';
		}).trim();

		// Extract the time components using regex
		const timeRegex = /(\d{1,2})(?::(\d{2}))?(?:\s*([aApP][mM]))?/;
		const match = cleaned.match(timeRegex);

		if (!match) return 'No specific time';

		// Parse the hour and minute
		const hours = parseInt(match[1], 10);
		const minutes = match[2] ? parseInt(match[2], 10) : 0;

		// Determine if it's AM or PM
		let isPM = /\b[pP][mM]\b/.test(cleaned);
		const hasExplicitPeriod = /\b[aApP][mM]\b/.test(cleaned);

		// If no explicit AM/PM is specified, infer based on hour
		// Most event times between 1-5 are PM, after work hours
		if (!hasExplicitPeriod) {
			isPM = (hours >= 1 && hours < 12);
		}

		// Create a dayjs object with the correct hours and minutes
		const time = dayjs()
			.hour(isPM && hours < 12 ? hours + 12 : (hours === 12 && !isPM ? 0 : hours))
			.minute(minutes)
			.second(0);

		// Always format with AM/PM indicator
		return time.format('hh:mm A') + timezone;
	}

	async parseEventDetails(url: string) {
		console.log('Parsing event details for:', url);
		console.log('API Key present:', !!this.apiKey);

		if (!this.apiKey) {
			console.error('No API key available');
			return this.getFallback();
		}

		const decodedUrl = decodeURIComponent(url);
		const cacheKey = `analysis:${decodedUrl}`;

		try {
			const cached = await this.kv.get(cacheKey);
			if (cached) {
				console.log('Using cached analysis');
				const parsedCache = JSON.parse(cached);
				console.log('Cached data:', parsedCache);
				if (!parsedCache.title || !parsedCache.date) {
					console.log('Invalid cached data, re-analyzing');
					await this.kv.delete(cacheKey);
				} else {
					return parsedCache;
				}
			}

			console.log('Fetching URL content...');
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
			let image: string | null = null;

			if (contentType === 'html') {
				const cleaned = this.cleanHtmlForAI(initialContent as string);
				contentForAI = cleaned.content;
				image = cleaned.image || null;
			} else if (parser instanceof InstagramParser) {
				const preProcessed = parser.parse(initialContent);
				contentForAI = parser.formatForAI(initialContent);

				// Get image from the parsed Instagram data
				image = preProcessed?.image || null;
			} else {
				contentForAI = this.cleanHtml(typeof initialContent === 'string' ? initialContent : JSON.stringify(initialContent));
				image = null;
			}

			console.log('Content prepared for AI analysis:', contentForAI.length, 'characters');
			console.log(contentForAI);

			console.log('Sending request to Groq...');
			const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${this.apiKey}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({
					// model: 'llama-3.3-70b-versatile',
					model: 'llama-3.1-8b-instant',
					messages: [
						{
							role: 'system',
							content: `You are a precise event detail extractor. Extract event information for each field, format each, and return it in this exact JSON structure:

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
    "start": string, // Time in format like "7:30 PM"
    "end"?: string, // Same format as start
    "times"?: string[] // Array of times
  },
  "location": string, // Formatted physical address, venue or digital location/link
  "description": string, // Brief event description, make sure it is well formatted and brief
  "accessibility_caption": string, // For image descriptions, especially from social media posts
  "price": string, // Price information including any fees
  "organizer": string, // Event host/organization
  "image": string // If a URL to an image for the event is present in the content, include it here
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

For Instagram Posts:
1. Use description/caption AND the accessibility caption for the event details.
2. If the content includes an "image" field, or a media array with image URLs, include the first image URL in the "image" field of your response.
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
				return this.getFallback();
			}

			const result = (await groqResponse.json()) as Record<string, any>;
			console.log('Raw Groq response:', result);

			const text = result.choices?.[0]?.message?.content;
			if (!text) {
				console.error('No content in Groq response');
				return this.getFallback();
			}

			console.log('Groq text response:', text);
			const details = this.parseResponse(text, image);
			console.log('Parsed details:', details);

			if (!details.title || !details.date) {
				console.error('Missing required fields after parsing');
				return this.getFallback();
			}

			await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 });
			return details;
		} catch (error) {
			console.error('Parse error:', error);
			return this.getFallback();
		}
	}

	private cleanHtml(html: string): string {
		return html
			.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
			.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
			.replace(/<[^>]+>/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 30000);
	}

	private cleanHtmlForAI(html: string): { content: string; image?: string } {
		// Extract Open Graph image
		const ogImageMatch = html.match(/<meta\s+property="og:image"\s+content="([^"]*)"/i);
		const image = ogImageMatch?.[1] || '';

		// Clean HTML content
		const cleaned = this.cleanHtml(html)
			.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
			.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
			.replace(/<!--.*?-->/gs, '');

		return { content: cleaned, image };
	}

	private parseResponse(text: string, image: string | null) {
		try {
			const data = JSON.parse(this.decodeAllEscapes(text));
			this.cleanAllTextFields(data); // Clean all text fields

			// Validate and process date
			const dateValidation = this.validateDateStructure(data.date);

			// Process time with our simplified approach
			let timeValue = data.time || 'No specific time';

			// Handle time no matter what format it's in (string or object)
			// Our parseTime method can handle all cases
			const formattedTime = this.parseTime(timeValue);

			// Add google maps link to location if available
			const location = data.location || 'Location Unknown';
			const mapLink = data.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(data.location)}` : '';

			// Ensure we keep both description and accessibility_caption as separate fields
			const description = data.description || 'No description available';
			const accessibilityCaption = data.accessibility_caption || '';

			// Always use the image URL from the parser if available, otherwise try to find from original data
			let imageUrl = image;

			// If we don't have an image URL yet, try to find one from original data
			if (!imageUrl) {
				// Check if this might be Instagram data with a nested media object
				const originalText = text.replace(/\\"/g, '"'); // Fix potential escaping issues
				const mediaMatch = originalText.match(/"media":\s*\[\s*{\s*"type":\s*"[^"]*",\s*"url":\s*"([^"]*)"/);
				if (mediaMatch && mediaMatch[1]) {
					imageUrl = mediaMatch[1];
				}

				// Check for direct image property
				const imageMatch = originalText.match(/"image":\s*"([^"]*)"/);
				if (!imageUrl && imageMatch && imageMatch[1]) {
					imageUrl = imageMatch[1];
				}
			}

			return {
				title: data.title || 'Untitled Event',
				date: dateValidation.formattedDate || 'Date TBD',
				time: formattedTime,
				location,
				mapLink,
				description: description,
				accessibility_caption: accessibilityCaption,
				price: data.price || 'Price not specified',
				organizer: data.organizer || 'Organizer not specified',
				dateValidation,
				image: imageUrl,
			};
		} catch {
			return {
				...this.getFallback(),
				dateValidation: {
					isValid: false,
					formattedDate: null,
					reason: 'Failed to parse date structure',
				},
				image: image || null, // Preserve the image URL even in error case
			};
		}
	}

	// Recursively clean all string fields in an object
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

	// Robust decoder for all types of escape sequences
	private decodeAllEscapes(text: string): string {
		if (!text) return text;

		try {
			// Step 1: Handle JavaScript unicode escapes
			let decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => {
				return String.fromCodePoint(parseInt(hex, 16));
			});

			// Step 2: Use html-entities library for comprehensive decoding
			decoded = decode(decoded, { level: 'all' });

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

	// Original decode method, retained for backward compatibility
	private decodeUnicodeEscapes(text: string): string {
		return this.decodeAllEscapes(text);
	}

	/**
	 * Public debug method for testing Unicode escape sequence handling
	 */
	testDecodeText(text: string): string {
		return this.decodeAllEscapes(text);
	}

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
	 * Determines if a time string is valid
	 */
	private isValidTime(timeStr: string): boolean {
		if (!timeStr || timeStr === 'No specific time') return false;

		// Remove timezone if present
		const withoutTimezone = timeStr.replace(/\b[A-Z]{2,5}\b/g, '').trim();

		// For ranges, check each part
		if (timeStr.includes('-')) {
			return timeStr.split('-')
				.map(part => part.trim())
				.some(part => dayjs(part, ['h:mm A', 'hh:mm A', 'h A', 'HH:mm']).isValid());
		}

		// For comma-separated list, check any part
		if (timeStr.includes(',')) {
			return timeStr.split(',')
				.map(part => part.trim())
				.some(part => this.isValidTime(part));
		}

		// For single time
		return dayjs(withoutTimezone, ['h:mm A', 'hh:mm A', 'h A', 'HH:mm']).isValid();
	}
}
