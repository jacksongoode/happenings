import { parse, isValid, format } from 'date-fns';
import { ParserRegistry } from '../services/parsers/index';

export interface DateInfo {
	type: 'single' | 'range' | 'series';
	start: string;
	end?: string;
	dates?: string[];
	recurrence?: {
		frequency: 'daily' | 'weekly' | 'monthly';
		dayOfWeek?: string[];
		interval?: number;
		until?: string;
	};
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

	private parseDate(dateInfo: DateInfo | string): string | null {
		if (!dateInfo) return null;

		try {
			// Handle string format for backward compatibility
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

	// Unified date/time handling constants
	private readonly DATE_FORMATS = ['yyyy-MM-dd', 'MMM d yyyy', 'MMMM d yyyy', 'd MMM yyyy', 'd MMMM yyyy', 'MM/dd/yyyy'];

	private readonly TIME_REGEX = /^(\d{1,2})(?::(\d{2}))?\s*([AP]M)\b\s*([A-Z]{2,5})?$/i;

	private invalidResult(reason: string): DateValidationResult {
		return { isValid: false, formattedDate: null, reason };
	}

	// Consolidated date parser
	private parseSingleDate(dateStr: string): DateValidationResult {
		if (!dateStr) return this.invalidResult('No date provided');

		const cleanDate = dateStr.replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();

		// Handle ISO dates first
		if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
			const date = parse(cleanDate, 'yyyy-MM-dd', new Date());
			if (isValid(date)) return this.validateAndFormatDate(date);
		}

		// Handle dates without years
		const [baseDate, year] = this.extractYear(cleanDate);

		// Try all formats with extracted year
		for (const fmt of this.DATE_FORMATS) {
			try {
				const date = parse(`${baseDate} ${year}`, fmt, new Date());
				if (isValid(date)) return this.validateAndFormatDate(date);
			} catch {}
		}

		return this.invalidResult('Unrecognized date format');
	}

	// Helper to handle year-less dates
	private extractYear(input: string): [string, number] {
		const currentYear = new Date().getFullYear();
		const clean = input.replace(/\b\d{4}\b/, '').trim();

		// If explicit year exists, use it
		const yearMatch = input.match(/\b(\d{4})\b/);
		if (yearMatch) return [clean, parseInt(yearMatch[1])];

		// Test if date with current year is valid
		const testDate = parse(`${clean} ${currentYear}`, 'MMM d yyyy', new Date());
		return isValid(testDate) && testDate >= new Date() ? [clean, currentYear] : [clean, currentYear + 1];
	}

	private validateAndFormatDate(date: Date): DateValidationResult {
		if (!isValid(date)) return { isValid: false, formattedDate: null, reason: 'Invalid date format' };

		// Create local date comparison points
		const now = new Date();
		const localNow = new Date(now.getFullYear(), now.getMonth(), now.getDate());

		// Allow events up to 1 year in the past (local time)
		const pastThreshold = new Date(localNow);
		pastThreshold.setFullYear(localNow.getFullYear() - 1);

		// Accept events up to 1 year in the future (local time)
		const futureThreshold = new Date(localNow);
		futureThreshold.setFullYear(localNow.getFullYear() + 1);
		futureThreshold.setMonth(11, 31); // December 31st

		// Normalize the event's date to local midnight
		const localEventDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

		if (localEventDate < pastThreshold) {
			return {
				isValid: false,
				formattedDate: null,
				reason: `Event date (${format(date, 'MMM d, yyyy')}) is more than 1 year in the past`,
			};
		}

		if (localEventDate > futureThreshold) {
			return {
				isValid: false,
				formattedDate: null,
				reason: `Event date (${format(date, 'MMM d, yyyy')}) is more than 1 year in the future`,
			};
		}

		return {
			isValid: true,
			formattedDate: `${localEventDate.getFullYear()}-${String(localEventDate.getMonth() + 1).padStart(2, '0')}-${String(localEventDate.getDate()).padStart(2, '0')}`,
		};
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
					if (!timeInfo.end) return this.parseSingleTime(timeInfo.start);
					return `${this.parseSingleTime(timeInfo.start)} - ${this.parseSingleTime(timeInfo.end)}`;
				case 'multiple':
					const times = timeInfo.times?.map((t) => this.parseSingleTime(t)) || [];
					return times.length ? times.join(', ') : 'No specific time';
				default:
					return 'No specific time';
			}
		} catch {
			return 'No specific time';
		}
	}

	// Simplified time parser
	private parseSingleTime(timeStr: string): string {
		if (!timeStr) return 'No specific time';

		const match = timeStr.replace(/\./g, '').match(this.TIME_REGEX);
		if (!match) return 'No specific time';

		const [_, hour, minutes = '00', period, tz] = match;
		const formattedHour = hour.padStart(2, '0');
		const formattedMinutes = minutes.padEnd(2, '0');
		const timezone = tz ? ` ${tz.toUpperCase()}` : '';

		return `${formattedHour}:${formattedMinutes} ${period.toUpperCase()}${timezone}`;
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
			let response: Response;
			let html: string;

			// Check for custom parser first
			const parser = ParserRegistry.getParser(decodedUrl);
			if (parser) {
				try {
					// Try different Instagram API variations
					const variations = [
						// First try: Standard API with __a=1&__d=dis
						{
							url: (u: URL) => {
								const path = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
								u.pathname = path;
								u.searchParams.set('__a', '1');
								u.searchParams.set('__d', 'dis');
								return u;
							}
						},
						// Second try: Original URL without params
						{
							url: (u: URL) => {
								const path = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
								u.pathname = path;
								u.searchParams.delete('__a');
								u.searchParams.delete('__d');
								return u;
							}
						}
					];

					// Try each variation until one works
					for (const variation of variations) {
						try {
							const jsonUrl = variation.url(new URL(decodedUrl));
							console.log('Trying Instagram endpoint:', jsonUrl.toString());

							response = await fetch(jsonUrl.toString(), {
								headers: {
									'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
									'Accept': 'text/html,application/json,application/xhtml+xml;q=0.9,image/webp,*/*;q=0.8',
									'Accept-Language': 'en-US,en;q=0.5',
									'Accept-Encoding': 'gzip, deflate, br',
									'DNT': '1',
									'Connection': 'keep-alive',
									'Sec-Fetch-Dest': 'document',
									'Sec-Fetch-Mode': 'navigate',
									'Sec-Fetch-Site': 'none',
									'Pragma': 'no-cache',
									'Cache-Control': 'no-cache'
								},
							});

							if (response.ok) {
								// Clone the response for potential HTML fallback
								const responseClone = response.clone();
								try {
									const contentType = response.headers.get('content-type');
									console.log('Response content type:', contentType);

									if (contentType?.includes('application/json')) {
										const jsonData = await response.json() as Record<string, any>;
										console.log('Successfully parsed JSON response');

										// Check if response indicates login required
										if (jsonData.require_login || jsonData.message?.includes('login')) {
											console.log('Login required for:', jsonUrl.toString());
											continue;
										}

										const details = parser.parse(jsonData);
										if (details?.title && details?.date) {
											await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 });
											return details;
										}
									} else {
										console.log('Response is not JSON, trying HTML parsing');
										const htmlContent = await responseClone.text();
										const details = parser.parse(htmlContent);
										if (details?.title && details?.date) {
											await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 });
											return details;
										}
									}
								} catch (parseError) {
									console.log('Error parsing response:', parseError);
									// If JSON parsing fails, try parsing the response as HTML using the cloned response
									const htmlContent = await responseClone.text();
									const details = parser.parse(htmlContent);
									if (details?.title && details?.date) {
										await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 });
										return details;
									}
								}
							} else {
								console.log(`Instagram fetch failed for ${jsonUrl.toString()}: ${response.status}`);
							}
						} catch (error) {
							console.log('Error trying variation:', error);
							continue;
						}
					}

					console.error('All Instagram API variations failed, falling back to HTML');
					// Fall through to regular HTML processing
				} catch (error) {
					console.error('Instagram parser failed completely, falling back to standard analysis:', error);
					// Continue to regular processing
				}
			}

			// Regular HTML fetch for other URLs
			response = await fetch(decodedUrl, {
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

			html = await response.text();

			console.log('HTML content length:', html.length);
			const cleanHtml = this.cleanHtml(html);
			console.log('Cleaned HTML length:', cleanHtml.length);

			console.log('Sending request to Groq...');
			const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${this.apiKey}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({
					model: 'llama-3.3-70b-versatile',
					messages: [
						{
							role: 'system',
							content: `You are a precise event detail extractor. Extract event information and return it in this exact JSON structure:

{
  "title": string,  // Clear, concise event title
  "date": {
    "type": "single" | "range" | "series",  // Must be one of these exact values
    "start": string,  // Required, format: "YYYY-MM-DD"
    "end"?: string,   // Optional, format: "YYYY-MM-DD", required for range type
    "dates"?: string[],  // Optional array of "YYYY-MM-DD" strings for series type
    "recurrence"?: {     // Optional for series type
      "frequency": "daily" | "weekly" | "monthly",
      "dayOfWeek": string[],  // e.g. ["Monday", "Wednesday"]
      "interval": number,     // e.g. 1 for every week, 2 for every other week
      "until": string        // format: "YYYY-MM-DD"
    }
  },
  "time": {
    "type": "single" | "range" | "multiple",
    "start": string,         // Format: "HH:MM AM/PM [TZ]" (e.g. "02:30 PM PST"), use local time (${Intl.DateTimeFormat().resolvedOptions().timeZone}) if no TZ specified
    "end"?: string,          // Same format as start
    "times"?: string[]       // Array of times
  },
  "location": string,        // Physical venue and address
  "description": string,     // Brief event description
  "price": string,          // Price information including any fees
  "organizer": string       // Event host/organization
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
`,
						},
						{
							role: 'user',
							content: cleanHtml,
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
			const details = this.parseResponse(text);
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

	private parseResponse(text: string) {
		try {
			const data = JSON.parse(text);
			const dateValidation = this.validateAndFormatDate(new Date(data.date.start));

			// Only add this validation check
			if (!dateValidation.isValid) {
				return {
					...this.getFallback(),
					dateValidation,
					title: data.title || 'Invalid Event Date',
				};
			}

			// Validate time structure if present
			if (data.time) {
				if (typeof data.time === 'string') {
					if (!this.isValidTime(this.parseSingleTime(data.time))) {
						console.error('Invalid time format:', data.time);
						data.time = 'No specific time';
					}
				} else {
					// Handle structured time format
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
			}

			// Add google maps link to location if available
			const location = data.location || 'Location Unknown';
			const mapLink = data.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(data.location)}` : '';

			return {
				title: data.title || 'Untitled Event',
				date: dateValidation.formattedDate || 'Date TBD',
				time: this.parseTime(data.time || ''),
				location,
				mapLink,
				description: data.description || 'No description available',
				price: data.price || 'Price not specified',
				organizer: data.organizer || 'Organizer not specified',
				dateValidation,
			};
		} catch {
			return {
				...this.getFallback(),
				dateValidation: {
					isValid: false,
					formattedDate: null,
					reason: 'Failed to parse date structure',
				},
			};
		}
	}

	private getFallback() {
		return {
			title: 'Unable to Parse Event',
			date: 'Date TBD',
			time: 'No specific time',
			location: 'Location Unknown',
			description: 'No description available',
			price: 'Price not specified',
			organizer: 'Organizer not specified',
		};
	}

	private validateDateStructure(dateInfo: DateInfo | string): boolean {
		if (!dateInfo) return false;

		try {
			if (typeof dateInfo === 'string') {
				return this.parseSingleDate(dateInfo).isValid;
			}

			if (!dateInfo.type) {
				console.error('Missing date type:', dateInfo);
				return false;
			}

			switch (dateInfo.type) {
				case 'single':
					if (!dateInfo.start) {
						console.error('Missing start date for single event');
						return false;
					}
					return this.parseSingleDate(dateInfo.start).isValid;

				case 'range':
					if (!dateInfo.start || !dateInfo.end) {
						console.error('Missing start/end for range');
						return false;
					}
					return this.parseSingleDate(dateInfo.start).isValid && this.parseSingleDate(dateInfo.end).isValid;

				case 'series':
					// Series requires either start date or dates array
					const hasStart = !!dateInfo.start;
					const hasDates = Array.isArray(dateInfo.dates) && dateInfo.dates.length > 0;

					if (!hasStart && !hasDates) {
						console.error('Series missing both start and dates');
						return false;
					}

					// Validate at least one valid occurrence exists
					let hasValidDate = false;
					const validateDate = (d: string) => {
						const result = this.parseSingleDate(d);
						if (!result.isValid) {
							console.debug('Invalid series date:', d, 'Reason:', result.reason);
						}
						return result.isValid;
					};

					if (hasDates && dateInfo.dates) {
						// Add null check for TypeScript
						hasValidDate = dateInfo.dates.some(validateDate);
						if (!hasValidDate) {
							console.error('Series has no valid dates in array');
							return false;
						}
					} else if (hasStart && dateInfo.start) {
						// Add null check for TypeScript
						hasValidDate = validateDate(dateInfo.start);
					}

					// Validate recurrence pattern if present
					if (dateInfo.recurrence) {
						if (!['daily', 'weekly', 'monthly'].includes(dateInfo.recurrence.frequency)) {
							console.error('Invalid recurrence frequency:', dateInfo.recurrence.frequency);
							return false;
						}
						if (dateInfo.recurrence.until && !this.parseSingleDate(dateInfo.recurrence.until).isValid) {
							console.error('Invalid recurrence until date:', dateInfo.recurrence.until);
							return false;
						}
					}

					return hasValidDate;

				default:
					console.error('Invalid date type:', dateInfo.type);
					return false;
			}
		} catch (error) {
			console.error('Date validation error:', error);
			return false;
		}
	}

	// Strict time validation
	private isValidTime(timeStr: string): boolean {
		return timeStr === 'No specific time' || /^\d{2}:\d{2} [AP]M(?: [A-Z]{2,5})?$/.test(timeStr);
	}
}
