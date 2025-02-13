import { parse, isValid, format } from 'date-fns';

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
	constructor(private apiKey: string, private kv: KVNamespace) {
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

	private parseSingleDate(dateStr: string): DateValidationResult {
		if (!dateStr) return { isValid: false, formattedDate: null, reason: 'No date provided' };
		const trimmed = dateStr.trim();

		try {
			// First, try parsing as ISO format
			if (trimmed.match(/^\d{4}-\d{2}-\d{2}$/)) {
				const date = new Date(trimmed + 'T00:00:00');
				if (isValid(date)) {
					return this.validateAndFormatDate(date);
				}
			}

			// Clean the date string
			const cleanDate = trimmed
				.replace(/[.,]/g, '')  // Remove periods and commas
				.replace(/\s+/g, ' ')  // Normalize spaces
				.trim();

			// If no year is provided, try with current year first
			if (!cleanDate.match(/\d{4}/)) {
				const currentYear = new Date().getFullYear();
				const withCurrentYear = `${cleanDate} ${currentYear}`;

				// Try parsing with current year
				const formats = [
					'MMM d yyyy', 'MMMM d yyyy',
					'd MMM yyyy', 'd MMMM yyyy',
					'yyyy-MM-dd', 'MM/dd/yyyy'
				];

				for (const fmt of formats) {
					try {
						const date = parse(withCurrentYear, fmt, new Date());
						if (isValid(date)) {
							const result = this.validateAndFormatDate(date);
							if (result.isValid) {
								return result;
							}
						}
					} catch {
						continue;
					}
				}

				// If current year fails, try next year (if date is in the past)
				const dateWithCurrentYear = parse(withCurrentYear, 'MMM d yyyy', new Date());
				if (isValid(dateWithCurrentYear) && dateWithCurrentYear < new Date()) {
					const withNextYear = `${cleanDate} ${currentYear + 1}`;
					try {
						const nextYearDate = parse(withNextYear, 'MMM d yyyy', new Date());
						if (isValid(nextYearDate)) {
							return this.validateAndFormatDate(nextYearDate);
						}
					} catch {
						// Continue to regular parsing if next year fails
					}
				}
			}

			// Regular date parsing with various formats
			const formats = [
				'MMM d yyyy', 'MMMM d yyyy',
				'd MMM yyyy', 'd MMMM yyyy',
				'yyyy-MM-dd', 'MM/dd/yyyy'
			];

			for (const fmt of formats) {
				try {
					const date = parse(cleanDate, fmt, new Date());
					if (isValid(date)) {
						const result = this.validateAndFormatDate(date);
						if (result.formattedDate) {
							return result;
						}
					}
				} catch {
					continue;
				}
			}

			return {
				isValid: false,
				formattedDate: null,
				reason: 'Failed to parse date format'
			};
		} catch (error) {
			console.error('Date parsing error:', error, 'for date:', dateStr);
			return {
				isValid: false,
				formattedDate: null,
				reason: 'Failed to parse date format'
			};
		}
	}

	private validateAndFormatDate(date: Date): DateValidationResult {
		if (!isValid(date)) return { isValid: false, formattedDate: null, reason: 'Invalid date format' };

		// Normalize today's date (local midnight)
		const now = new Date();
		now.setHours(0, 0, 0, 0);

		// Allow events up to 1 year in the past
		const pastThreshold = new Date(now);
		pastThreshold.setFullYear(now.getFullYear() - 1);

		// Accept events up to 1 year in the future
		const futureThreshold = new Date(now);
		futureThreshold.setFullYear(now.getFullYear() + 1);
		futureThreshold.setMonth(11, 31); // December 31st
		futureThreshold.setHours(23, 59, 59, 999);

		// Normalize the event's date to midnight
		const compareDate = new Date(date);
		compareDate.setHours(0, 0, 0, 0);

		if (compareDate < pastThreshold) {
			return {
				isValid: false,
				formattedDate: null,
				reason: `Event date (${format(date, 'MMM d, yyyy')}) is more than 1 year in the past`
			};
		}

		if (compareDate > futureThreshold) {
			return {
				isValid: false,
				formattedDate: null,
				reason: `Event date (${format(date, 'MMM d, yyyy')}) is more than 1 year in the future`
			};
		}

		return {
			isValid: true,
			formattedDate: format(date, 'yyyy-MM-dd')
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
					const times = timeInfo.times?.map(t => this.parseSingleTime(t)) || [];
					return times.length ? times.join(', ') : 'No specific time';
				default:
					return 'No specific time';
			}
		} catch {
			return 'No specific time';
		}
	}

	private parseSingleTime(timeStr: string): string {
		if (!timeStr) return 'No specific time';

		try {
			// Normalize time format
			const cleaned = timeStr
				.toLowerCase()
				.replace(/\./g, '')
				.replace(/\s+/g, ' ')
				.trim();

			// Handle various time formats
			if (cleaned.match(/^\d{1,2}:\d{2}$/)) {
				// 24-hour format (14:30)
				const [hours, minutes] = cleaned.split(':');
				const h = parseInt(hours);
				const ampm = h >= 12 ? 'PM' : 'AM';
				const h12 = h % 12 || 12;
				return `${h12}:${minutes} ${ampm}`;
			}

			if (cleaned.match(/^\d{1,2}:\d{2}\s*[ap]m$/)) {
				// 12-hour format (2:30 pm)
				return cleaned.replace(/([ap])m/, (_, p) => p.toUpperCase() + 'M');
			}

			if (cleaned.match(/^\d{1,2}[ap]m$/)) {
				// Short format (2pm)
				const hour = parseInt(cleaned);
				return `${hour}:00 ${cleaned.slice(-2).toUpperCase()}M`;
			}

			// Add military time handling
			if (cleaned.match(/^\d{4}$/)) { // 1430
				const hours = parseInt(cleaned.substring(0, 2));
				const minutes = cleaned.substring(2, 4);
				const ampm = hours >= 12 ? 'PM' : 'AM';
				const h12 = hours % 12 || 12;
				return `${h12}:${minutes} ${ampm}`;
			}

			// Add handling for 24-hour format without colon
			if (cleaned.match(/^\d{3,4}[ap]m$/i)) { // 230pm, 1430pm
				const time = cleaned.replace(/(\d)([ap]m)/i, '$1 $2');
				return this.parseSingleTime(time);
			}

			return 'No specific time';
		} catch {
			return 'No specific time';
		}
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
			const response = await fetch(url, {
				headers: {
					'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
					'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
					'Accept-Language': 'en-US,en;q=0.5'
				}
			});

			if (!response.ok) {
				console.error(`Fetch failed for ${url}: ${response.status}`);
				return this.getFallback();
			}

			const html = await response.text();
			console.log('HTML content length:', html.length);
			const cleanHtml = this.cleanHtml(html);
			console.log('Cleaned HTML length:', cleanHtml.length);

			console.log('Sending request to Groq...');
			const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
				method: 'POST',
				headers: {
					'Authorization': `Bearer ${this.apiKey}`,
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					model: 'llama-3.1-8b-instant',
					messages: [{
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
    "type": "single" | "range" | "multiple",  // Must be one of these exact values
    "start": string,         // Required, format: "HH:MM AM" or "HH:MM PM"
    "end"?: string,          // Optional, same format as start, required for range type
    "times"?: string[]       // Optional array of times for multiple type
  },
  "location": string,        // Physical venue and address
  "description": string,     // Brief event description
  "price": string,          // Price information including any fees
  "organizer": string       // Event host/organization
}

Important Date Rules:
1. All dates must be in YYYY-MM-DD format
2. If a date is provided without a year:
   - Use the current year (${new Date().getFullYear()})
   - If that would make the date in the past, use next year
3. Events can be scheduled up to:
   - 1 year in the past
   - 1 year in the future
4. For recurring events, at least one occurrence must be within this range
5. Required fields cannot be null or missing

If any required field cannot be determined with high confidence, return null for that field rather than guessing.`
					}, {
						role: 'user',
						content: cleanHtml
					}],
					temperature: 0.1,
					response_format: { type: "json_object" }
				})
			});

			if (!groqResponse.ok) {
				const errorText = await groqResponse.text();
				console.error('Groq API error:', errorText);
				return this.getFallback();
			}

			const result = await groqResponse.json();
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
					title: data.title || 'Invalid Event Date'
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
			const mapLink = data.location
				? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(data.location)}`
				: '';

			return {
				title: data.title || 'Untitled Event',
				date: dateValidation.formattedDate || 'Date TBD',
				time: this.parseTime(data.time || ''),
				location,
				mapLink,
				description: data.description || 'No description available',
				price: data.price || 'Price not specified',
				organizer: data.organizer || 'Organizer not specified',
				dateValidation
			};
		} catch {
			return {
				...this.getFallback(),
				dateValidation: {
					isValid: false,
					formattedDate: null,
					reason: 'Failed to parse date structure'
				}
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
			organizer: 'Organizer not specified'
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
					return this.parseSingleDate(dateInfo.start).isValid &&
						   this.parseSingleDate(dateInfo.end).isValid;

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

					if (hasDates && dateInfo.dates) {  // Add null check for TypeScript
						hasValidDate = dateInfo.dates.some(validateDate);
						if (!hasValidDate) {
							console.error('Series has no valid dates in array');
							return false;
						}
					} else if (hasStart && dateInfo.start) {  // Add null check for TypeScript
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

	private isValidTime(time: string): boolean {
		return /^(1[0-2]|0?[1-9]):[0-5][0-9] [AP]M$/i.test(time);
	}
}
