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

	// Methods begin with validateDateRange
	private validateDateRange(date: Date): DateValidationResult {
		// Using Day.js for date range validation
		const dateObj = dayjs(date);
		const today = dayjs();
		const oneYearAhead = today.add(1, 'year');

		// Check if date is between today and 1 year from now
		if (dateObj.isBefore(today, 'day')) {
			return {
				isValid: false,
				formattedDate: null,
				reason: 'Date is in the past',
			};
		}

		if (dateObj.isAfter(oneYearAhead, 'day')) {
			return {
				isValid: false,
				formattedDate: null,
				reason: 'Date is too far in the future',
			};
		}

		return {
			isValid: true,
			formattedDate: dateObj.format('YYYY-MM-DD'),
		};
	}

	private parseDate(dateInfo: DateInfo | string): string | null {
		if (!dateInfo) return null;

		try {
			// Handle string format (backward compatibility)
			if (typeof dateInfo === 'string') {
				// Try parsing with common date formats using Day.js
				const formats = ['YYYY-MM-DD', 'MMM D YYYY', 'MMMM D YYYY', 'D MMM YYYY', 'D MMMM YYYY', 'MM/DD/YYYY'];
				for (const format of formats) {
					const parsed = dayjs(dateInfo, format);
					if (parsed.isValid()) {
						// Validate parsed date is within acceptable range
						const validationResult = this.validateDateRange(parsed.toDate());
						if (validationResult.isValid) {
							return validationResult.formattedDate;
						}
					}
				}
				return null;
			}

			// Handle structured date format
			switch (dateInfo.type) {
				case 'single':
					const parsed = dayjs(dateInfo.start);
					if (parsed.isValid()) {
						const validationResult = this.validateDateRange(parsed.toDate());
						return validationResult.isValid ? validationResult.formattedDate : null;
					}
					return null;

				case 'range':
					// For a date range, we use the start date
					if (!dateInfo.start) return null;

					const startDate = dayjs(dateInfo.start);
					if (!startDate.isValid()) return null;

					const startValidation = this.validateDateRange(startDate.toDate());
					return startValidation.isValid ? startValidation.formattedDate : null;

				case 'series':
					// For a series, use the first upcoming date
					if (!dateInfo.dates || !dateInfo.dates.length) return null;

					// Find the first valid date in the series
					for (const dateStr of dateInfo.dates) {
						const seriesDate = dayjs(dateStr);
						if (seriesDate.isValid()) {
							const validation = this.validateDateRange(seriesDate.toDate());
							if (validation.isValid) {
								return validation.formattedDate;
							}
						}
					}
					return null;

				default:
					return null;
			}
		} catch (error) {
			console.error('Date parsing error:', error, 'for date:', dateInfo);
			return null;
		}
	}

	/**
	 * Parse time information into a readable string format
	 * Handles single times, ranges, and multiple times
	 */
	private parseTime(timeInfo: TimeInfo | string): string {
		// If there's no time info at all, return a simple message
		if (!timeInfo) return 'No specific time';

		try {
			// Handle string format (basic time, range, or comma-separated list)
			if (typeof timeInfo === 'string') {
				if (!timeInfo.trim()) return 'No specific time';

				// Check if this is a comma-separated list of times
				if (timeInfo.includes(',')) {
					const times = timeInfo
						.split(',')
						.map((t) => t.trim())
						.filter((t) => t)
						.map((t) => this.formatTimeString(t))
						.filter((t) => t !== 'No specific time');

					return times.length ? times.join(', ') : 'No specific time';
				}

				// Not a list, so it's either a single time or a range
				return this.formatTimeString(timeInfo);
			}

			// Handle structured time format
			switch (timeInfo.type) {
				case 'single':
					return this.formatTimeString(timeInfo.start);

				case 'range':
					// If no times provided, return default message
					if ((!timeInfo.start || !timeInfo.start.trim()) && (!timeInfo.end || !timeInfo.end.trim())) {
						return 'No specific time';
					}

					// Format start time
					const start = timeInfo.start ? this.formatTimeString(timeInfo.start) : null;

					// If no end time or same as start, just return start time
					if (!timeInfo.end || !timeInfo.end.trim() || timeInfo.end === timeInfo.start) {
						return start || 'No specific time';
					}

					// Format end time
					const end = this.formatTimeString(timeInfo.end);

					// If both times invalid, return default message
					if ((start === 'No specific time' || !start) && (end === 'No specific time' || !end)) {
						return 'No specific time';
					}

					// If one time is invalid, return the valid one
					if (start === 'No specific time' || !start) return end;
					if (end === 'No specific time' || !end) return start;

					// Both times valid, return formatted range
					return `${start} - ${end}`;

				case 'multiple':
					// Format and filter all valid times
					const validTimes = (timeInfo.times || [])
						.filter((t) => t && t.trim())
						.map((t) => this.formatTimeString(t))
						.filter((t) => t !== 'No specific time');

					return validTimes.length ? (validTimes.length === 1 ? validTimes[0] : validTimes.join(', ')) : 'No specific time';

				default:
					return 'No specific time';
			}
		} catch (error) {
			console.error('Time parsing error:', error);
			return 'No specific time';
		}
	}

	/**
	 * Format a time string into a standardized format
	 * Handles single times and time ranges
	 */
	private formatTimeString(timeStr: string): string {
		if (!timeStr || !timeStr.trim()) return 'No specific time';

		// Extract timezone if present (to reapply later)
		let timezone = '';
		const timezoneMatch = timeStr.match(/\b([A-Z]{2,5})\b/);
		if (timezoneMatch) {
			timezone = ` ${timezoneMatch[1]}`;
		}

		// Clean up the time string
		const cleaned = timeStr.replace(/\./g, '').trim();

		try {
			// Remove timezone and normalize AM/PM for parsing
			let withoutTimezone = cleaned.replace(/\b[A-Z]{2,5}\b/g, '').trim();

			// Replace any occurrence of AM PM with just one (to avoid duplication)
			withoutTimezone = withoutTimezone
				.replace(/(\d+):?(\d+)?\s*([aApP])[mM]?\s*([aApP])[mM]?/g, '$1:$2 $3M')
				.replace(/(\d+):?(\d+)?\s*([aApP])[mM]?/g, '$1:$2 $3M');

			// Try to parse with Day.js
			const timeParsed = dayjs(withoutTimezone, ['h:mm a', 'h:mm A', 'hh:mm a', 'hh:mm A', 'h a', 'h A', 'ha', 'hA', 'HH:mm']);

			if (timeParsed.isValid()) {
				return timeParsed.format('hh:mm A') + timezone;
			}
		} catch (e) {
			// Parsing failed
		}

		return 'No specific time' + timezone;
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

			// Ensure time is properly structured
			if (typeof data.time === 'string') {
				// If it's a simple string and it's empty or just "TBD" or similar, set to "No specific time"
				if (!data.time.trim() || /^(tbd|tba|none|unknown|not specified)$/i.test(data.time.trim())) {
					data.time = 'No specific time';
				}
			} else if (data.time && typeof data.time === 'object') {
				// Process structured time data
				switch (data.time.type) {
					case 'single':
						if (!this.isValidTime(data.time.start)) {
							console.error('Invalid single time:', data.time);
							data.time = 'No specific time';
						}
						break;
					case 'range':
						// Validate start time
						const startTimeValid = data.time.start && this.isValidTime(data.time.start);
						// Validate end time
						const endTimeValid = data.time.end && this.isValidTime(data.time.end);

						// If neither time is valid, set to "No specific time"
						if (!startTimeValid && !endTimeValid) {
							data.time = 'No specific time';
						}
						break;
					case 'multiple':
						// Check if we have any valid times in the array
						const validTimes = (data.time.times || []).filter((t: string) => t && this.isValidTime(t));

						// If no valid times, set to "No specific time"
						if (!validTimes.length) {
							data.time = 'No specific time';
						} else if (validTimes.length === 1) {
							// If only one valid time, convert to single format
							data.time = {
								type: 'single',
								start: validTimes[0],
							};
						} else {
							// Keep only valid times
							data.time.times = validTimes;
						}
						break;
					default:
						data.time = 'No specific time';
				}
			} else {
				// If time is missing or invalid, set to "No specific time"
				data.time = 'No specific time';
			}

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
				time: this.parseTime(data.time || ''),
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

	private validateDateStructure(dateData: any): DateValidationResult {
		// If we have a simple string, parse it directly
		if (typeof dateData === 'string') {
			// Try to parse the date string with Day.js
			const parsedDate = dayjs(dateData);
			if (parsedDate.isValid()) {
				return this.validateDateRange(parsedDate.toDate());
			}
			return this.invalidResult('Invalid date format');
		}

		// Handle structured date format
		if (dateData && typeof dateData === 'object') {
			// Make sure we have a start date
			if (!dateData.start) {
				return this.invalidResult('Missing start date');
			}

			try {
				// Parse the start date
				const startDate = dayjs(dateData.start);
				if (!startDate.isValid()) {
					return this.invalidResult('Invalid start date');
				}

				return this.validateDateRange(startDate.toDate());
			} catch (e) {
				return this.invalidResult('Date parsing error');
			}
		}

		return this.invalidResult('Invalid date structure');
	}

	/**
	 * Determines if a time string is valid
	 */
	private isValidTime(timeStr: string): boolean {
		if (!timeStr || timeStr === 'No specific time') return false;

		// Try to parse the time string with Day.js
		try {
			// For range format
			if (timeStr.includes('-')) {
				const parts = timeStr.split('-').map((p) => p.trim());
				return parts.some((part) => {
					// Remove timezone if present
					const withoutTimezone = part.replace(/\b[A-Z]{2,5}\b/g, '').trim();
					return dayjs(withoutTimezone, ['h:mm A', 'hh:mm A', 'h:mm a', 'hh:mm a', 'h A', 'hh A', 'h a', 'hh a', 'HH:mm']).isValid();
				});
			}

			// For comma-separated list
			if (timeStr.includes(',')) {
				const parts = timeStr.split(',').map((p) => p.trim());
				return parts.some((part) => this.isValidTime(part));
			}

			// For simple time
			// Remove timezone if present
			const withoutTimezone = timeStr.replace(/\b[A-Z]{2,5}\b/g, '').trim();
			return dayjs(withoutTimezone, ['h:mm A', 'hh:mm A', 'h:mm a', 'hh:mm a', 'h A', 'hh A', 'h a', 'hh a', 'HH:mm']).isValid();
		} catch (e) {
			return false;
		}
	}
}
