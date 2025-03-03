import { parse, isValid, format } from 'date-fns';
import { ParserRegistry } from './parsers';
import { InstagramParser } from './parsers/instagram';
import { decode } from 'html-entities';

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

	private readonly DATE_FORMATS = ['yyyy-MM-dd', 'MMM d yyyy', 'MMMM d yyyy', 'd MMM yyyy', 'd MMMM yyyy', 'MM/dd/yyyy'];

	private readonly TIME_REGEX = /^(\d{1,2})(?::(\d{2}))?\s*([AP]M?)\b\s*([A-Z]{2,5})?$/i;

	private invalidResult(reason: string): DateValidationResult {
		return { isValid: false, formattedDate: null, reason };
	}

	// Simplified date parser that handles various formats and provides validation
	private parseSingleDate(dateStr: string): DateValidationResult {
		if (!dateStr) return this.invalidResult('No date provided');

		// Clean the input
		const cleanDate = dateStr.replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();

		let parsedDate: Date | null = null;

		// Try parsing ISO format first (YYYY-MM-DD)
		if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
			parsedDate = parse(cleanDate, 'yyyy-MM-dd', new Date());
			if (isValid(parsedDate)) {
				return this.validateDateRange(parsedDate);
			}
		}

		// Handle dates that might be missing the year
		const currentYear = new Date().getFullYear();
		let dateWithYear = cleanDate;

		// If no year is in the string, add current year
		if (!cleanDate.match(/\b\d{4}\b/)) {
			// Use current year if date is in the future, next year if it's in the past
			const testMonth = cleanDate.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\b/i);
			const testDay = cleanDate.match(/\b\d{1,2}\b/);

			if (testMonth && testDay) {
				const testMonthIndex = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
					testMonth[0].substring(0, 3).toLowerCase(),
				);
				const testDayNum = parseInt(testDay[0]);

				const today = new Date();
				const isDateInPast = testMonthIndex < today.getMonth() || (testMonthIndex === today.getMonth() && testDayNum < today.getDate());

				// If the date has already passed this year, assume next year
				const yearToUse = isDateInPast ? currentYear + 1 : currentYear;
				dateWithYear = `${cleanDate} ${yearToUse}`;
			} else {
				dateWithYear = `${cleanDate} ${currentYear}`;
			}
		}

		// Try all supported formats
		for (const format of this.DATE_FORMATS) {
			try {
				parsedDate = parse(dateWithYear, format, new Date());
				if (isValid(parsedDate)) {
					return this.validateDateRange(parsedDate);
				}
			} catch {
				// Continue to the next format
			}
		}

		return this.invalidResult('Unrecognized date format');
	}

	// Simplified validation that checks if date is within reasonable range
	private validateDateRange(date: Date): DateValidationResult {
		if (!isValid(date)) {
			return this.invalidResult('Invalid date');
		}

		const now = new Date();
		const oneYearAgo = new Date(now);
		oneYearAgo.setFullYear(now.getFullYear() - 1);

		const oneYearFromNow = new Date(now);
		oneYearFromNow.setFullYear(now.getFullYear() + 1);

		// Normalize to midnight for comparison
		const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
		const normalizedPast = new Date(oneYearAgo.getFullYear(), oneYearAgo.getMonth(), oneYearAgo.getDate());
		const normalizedFuture = new Date(oneYearFromNow.getFullYear(), oneYearFromNow.getMonth(), oneYearFromNow.getDate());

		if (normalizedDate < normalizedPast) {
			return this.invalidResult(`Date (${format(date, 'MMM d, yyyy')}) is more than 1 year in the past`);
		}

		if (normalizedDate > normalizedFuture) {
			return this.invalidResult(`Date (${format(date, 'MMM d, yyyy')}) is more than 1 year in the future`);
		}

		// Format as YYYY-MM-DD
		return {
			isValid: true,
			formattedDate: format(date, 'yyyy-MM-dd'),
		};
	}

	private parseDate(dateInfo: DateInfo | string): string | null {
		if (!dateInfo) return null;

		try {
			// Handle string format
			if (typeof dateInfo === 'string') {
				return this.parseSingleDate(dateInfo).formattedDate;
			}

			// Handle structured format
			switch (dateInfo.type) {
				case 'single':
					return this.parseSingleDate(dateInfo.start).formattedDate;
				case 'range':
					return this.parseSingleDate(dateInfo.start).formattedDate;
				case 'series':
					if (dateInfo.dates && dateInfo.dates.length > 0) {
						return this.parseSingleDate(dateInfo.dates[0]).formattedDate;
					}
					return this.parseSingleDate(dateInfo.start).formattedDate;
				default:
					return null;
			}
		} catch (error) {
			console.error('Date parsing error:', error, 'for date:', dateInfo);
			return null;
		}
	}

	private parseTime(timeInfo: TimeInfo | string): string {
		if (!timeInfo) return 'No specific time';

		try {
			// Handle string format for backward compatibility
			if (typeof timeInfo === 'string') {
				return this.parseSingleTime(timeInfo);
			}

			// Handle structured time format
			switch (timeInfo.type) {
				case 'single':
					return this.parseSingleTime(timeInfo.start);
				case 'range':
					// For a multi-day event, we want to show both day's time ranges
					const firstDayTime = this.parseSingleTime(timeInfo.start);
					// If there's no end time or it's the same as start, just return the start time
					if (!timeInfo.end || timeInfo.end === timeInfo.start) {
						return firstDayTime;
					}
					// If we have different times for different days, show both
					const secondDayTime = this.parseSingleTime(timeInfo.end);
					// If the first day's time is "No specific time", just return the second day's time
					if (firstDayTime === 'No specific time') return secondDayTime;
					// If the second day's time is "No specific time", just return the first day's time
					if (secondDayTime === 'No specific time') return firstDayTime;
					// Otherwise, return both times with a separator
					return `Day 1: ${firstDayTime} / Day 2: ${secondDayTime}`;
				case 'multiple':
					const times = timeInfo.times?.map((t) => this.parseSingleTime(t)) || [];
					return times.length ? times.join(', ') : 'No specific time';
				default:
					return 'No specific time';
			}
		} catch (error) {
			console.error('Time parsing error:', error);
			return 'No specific time';
		}
	}

	// Simplified time parser
	private parseSingleTime(timeStr: string): string {
		if (!timeStr) return 'No specific time';

		// Check if we have a time range within a single field (e.g., "10am - 3pm PST")
		const rangeMatch = timeStr.match(/(\d{1,2})(?::(\d{2}))?\s*([ap]m?)\s*-\s*(\d{1,2})(?::(\d{2}))?\s*([ap]m?)\s*([A-Z]{2,5})?/i);

		if (rangeMatch) {
			// Process the start time
			const startHour = rangeMatch[1].padStart(2, '0');
			const startMinutes = (rangeMatch[2] || '00').padEnd(2, '0');
			const startPeriod = rangeMatch[3].toUpperCase().replace('A', 'AM').replace('P', 'PM');

			// Process the end time
			const endHour = rangeMatch[4].padStart(2, '0');
			const endMinutes = (rangeMatch[5] || '00').padEnd(2, '0');
			const endPeriod = rangeMatch[6].toUpperCase().replace('A', 'AM').replace('P', 'PM');

			// Include timezone if available
			const timezone = rangeMatch[7] ? ` ${rangeMatch[7]}` : '';

			return `${startHour}:${startMinutes} ${startPeriod} - ${endHour}:${endMinutes} ${endPeriod}${timezone}`;
		}

		// Handle single time (original logic)
		const match = timeStr.replace(/\./g, '').match(this.TIME_REGEX);
		if (!match) return 'No specific time';

		const [_, hour, minutes = '00', period] = match;
		const formattedHour = hour.padStart(2, '0');
		const formattedMinutes = minutes.padEnd(2, '0');

		return `${formattedHour}:${formattedMinutes} ${period.toUpperCase()}`;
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

				// Try to get image directly from JSON content if it's available
				let instagramData = null;
				try {
					// If contentForAI is JSON, parse it to extract the image URL
					instagramData = JSON.parse(contentForAI);
					image = instagramData.image || null;

					// If image is still null but media array exists with URLs, use the first one
					if (!image && instagramData.media && instagramData.media.length > 0) {
						image = instagramData.media[0].url || null;
					}
				} catch (e) {
					// If contentForAI is not valid JSON, use the preProcessed image
					image = preProcessed?.image || null;

					// If we still don't have an image, try a direct regex extract from the raw content
					if (!image && typeof initialContent === 'string') {
						try {
							// Try parsing it if it's JSON
							const rawData = typeof initialContent === 'string' ? JSON.parse(initialContent) : initialContent;
							if (rawData.image) {
								image = rawData.image;
							} else if (rawData.media && rawData.media[0] && rawData.media[0].url) {
								image = rawData.media[0].url;
							}
						} catch (jsonError) {
							// Last resort: regex match for image URLs
							const imageMatch = initialContent.match(/https:\/\/scontent[^"'\s]+/);
							if (imageMatch) {
								image = imageMatch[0];
							}
						}
					}
				}

				// If we have image URL from Instagram, make sure to use a proxy if needed
				if (image && image.startsWith('https://scontent-')) {
					// Using Instagram CDN image
				}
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
    "type": "single" | "range" | "series", // Must be one of these exact values
    "start": string, // Required, format: "YYYY-MM-DD"
    "end"?: string, // Optional, format: "YYYY-MM-DD", required for range type
    "dates"?: string[], // Optional array of "YYYY-MM-DD" strings for series type
    }
  },
  "time": {
    "type": "single" | "range" | "multiple",
    "start": string, // Format: "HH:MM AM/PM [TZ]" (e.g. "02:30 PM PST"), use local time (${Intl.DateTimeFormat().resolvedOptions().timeZone}) if no TZ specified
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
1. All dates must be in YYYY-MM-DD format
2. If a date is provided without a year use the current year (${new Date().getFullYear()})
3. For recurring events, at least one occurrence must be within this range
4. Required fields should be null or missing

If any required field cannot be determined with high confidence, return null for that field rather than guessing.

Time Handling Rules:
1. Always preserve explicit timezone abbreviations (e.g PST, EST).
2. If no timezone specified, assume ${Intl.DateTimeFormat().resolvedOptions().timeZone}.
3. Convert all times to 12-hour format with AM/PM.
4. Ensure that the time format is strictly followed: "HH:MM AM/PM" or "HH AM/PM".
5. List multiple timezone variants separately.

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
			const data = JSON.parse(text);
			let dateValidation: DateValidationResult = this.invalidResult('No date data');

			// Process all string fields to decode escape sequences
			this.cleanAllTextFields(data);

			// Unified date validation
			if (data.date) {
				dateValidation = this.validateDateStructure(data.date);
			}

			// Validate time structure if present
			if (data.time) {
				switch (data.time.type) {
					case 'single':
						if (!this.isValidTime(this.parseSingleTime(data.time.start))) {
							console.error('Invalid single time:', data.time);
							data.time = 'No specific time';
						}
						break;
					case 'range':
						const startValid = this.isValidTime(this.parseSingleTime(data.time.start));
						const endValid = this.isValidTime(this.parseSingleTime(data.time.end));
						if (!startValid || !endValid) {
							console.error('Invalid time range:', data.time);
							data.time = 'No specific time';
						}
						break;
					case 'multiple':
						if (!data.time.times?.every((t: string) => this.isValidTime(this.parseSingleTime(t)))) {
							console.error('Invalid multiple times:', data.time);
							data.time = 'No specific time';
						}
						break;
					default:
						data.time = 'No specific time';
				}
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
		if (!dateData) return this.invalidResult('No date data');

		try {
			return this.parseSingleDate(dateData.start);
		} catch (e) {
			return this.invalidResult('Date parsing error');
		}
	}

	// Strict time validation
	private isValidTime(timeStr: string): boolean {
		if (timeStr === 'No specific time') return true;

		// Check for standard time format
		if (/^\d{2}:\d{2} [AP]M(?: [A-Z]{2,5})?$/.test(timeStr)) return true;

		// Check for time range format
		if (/^\d{2}:\d{2} [AP]M - \d{2}:\d{2} [AP]M(?: [A-Z]{2,5})?$/.test(timeStr)) return true;

		// Check for multiple day format
		if (/^Day \d+: .+ \/ Day \d+: .+$/.test(timeStr)) return true;

		return false;
	}
}
