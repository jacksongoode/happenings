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
import eventPromptTemplate from './prompts/event.txt?raw';
import eventPhotoPromptTemplate from './prompts/event_photo.txt?raw'; // New prompt for photos
import { isValidUrl } from '../../common/utils/url-utils'; // Import the missing function

// Initialize Day.js plugins
dayjs.extend(customParseFormat);
dayjs.extend(localizedFormat);
dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isToday);
dayjs.extend(isBetween);

/**
 * Service class responsible for fetching content from a URL, using AI to parse
 * event details, and formatting the results.
 * Includes caching and handling for specific website parsers.
 */
export class EventParserService {
	// Add formats as a static readonly member
	private static readonly TIME_PARSE_FORMATS = [
		'h:mm A Z',
		'hh:mm A Z',
		'h A Z',
		'H:mm Z',
		'HH:mm Z',
		'h:mm A',
		'hh:mm A',
		'h A',
		'H:mm',
		'HH:mm',
	];

	/**
	 * Creates an instance of the EventParserService.
	 * @param apiKey The API key for the Groq service.
	 * @param kv The KVNamespace for caching results.
	 */
	constructor(
		private apiKey: string,
		private kv: KVNamespace,
	) {
		if (!this.apiKey) {
			console.error('Missing GROQ API key');
		}
	}

	/**
	 * Parses event details from a photo URL using a vision model.
	 * @param photoUrl The publicly accessible URL of the photo (e.g., R2 public URL).
	 * @param filename Optional filename for context.
	 * @param visitorTimezone Optional visitor timezone.
	 * @returns A promise resolving to the extracted event details object.
	 */
	async parseEventDetailsFromPhotoUrl(photoUrl: string, filename?: string, visitorTimezone?: string) {
		if (!this.apiKey) {
			console.error('No API key available for photo URL analysis');
			return this.getFallback(photoUrl); // Use photoUrl as potential image fallback
		}
		if (!isValidUrl(photoUrl)) {
			console.error('Invalid photo URL provided for analysis:', photoUrl);
			return this.getFallback(photoUrl);
		}

		// Caching based on URL might be feasible here if URLs are stable (e.g., R2 keys)
		// const cacheKey = `analysis:photo-url:${photoUrl}`;
		// const cached = await this.kv.get(cacheKey);
		// if (cached) { /* ... return cached ... */ }

		try {
			const currentYear = new Date().getFullYear();
			const currentTimezone = visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
			const processedPrompt = eventPhotoPromptTemplate
				.replace('{{CURRENT_YEAR}}', currentYear.toString())
				.replace('{{TIMEZONE}}', currentTimezone);

			// Prepare messages for Groq Vision API using the photo URL
			const messages = [
				{
					role: 'system',
					content: processedPrompt,
				},
				{
					role: 'user',
					content: [
						{
							type: 'text',
							text: `Extract event details from the following image. Provide the response in the requested JSON format.`,
						},
						{
							type: 'image_url',
							image_url: {
								url: photoUrl, // Pass the R2 public URL
							},
						},
					],
				},
			];

			console.log('Sending photo URL to Groq Vision API:', photoUrl);
			let groqResponse: Response;
			try {
				groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
					method: 'POST',
					headers: {
						Authorization: 'Bearer ' + this.apiKey,
						'Content-Type': 'application/json',
					},
					body: JSON.stringify({
						model: 'meta-llama/llama-4-maverick-17b-128e-instruct', // Or scout
						messages: messages,
						temperature: 0.1,
						max_completion_tokens: 2048,
						// response_format: { type: 'json_object' }, // Keep this commented out for now
					}),
				});
			} catch (fetchError) {
				console.error('!!! Groq Vision API fetch failed (URL method):', fetchError);
				if (fetchError instanceof Error) {
					console.error('Fetch Error Name:', fetchError.name);
					console.error('Fetch Error Message:', fetchError.message);
					console.error('Fetch Error Stack:', fetchError.stack);
				}
				return this.getFallback(photoUrl);
			}

			if (!groqResponse.ok) {
				const errorText = await groqResponse.text();
				console.error('Groq Vision API error (URL method):', errorText);
				return this.getFallback(photoUrl);
			}

			let result: Record<string, any>;
			try {
				result = (await groqResponse.json()) as Record<string, any>;
			} catch (jsonError) {
				console.error('!!! Failed to parse Groq Vision API JSON response (URL method):', jsonError);
				if (jsonError instanceof Error) {
					console.error('JSON Parse Error Name:', jsonError.name);
					console.error('JSON Parse Error Message:', jsonError.message);
					console.error('JSON Parse Error Stack:', jsonError.stack);
				}
				try {
					const errorBodyText = await groqResponse.text();
					console.error('Groq Response Body (Text):', errorBodyText);
				} catch (textError) {
					console.error('Could not read Groq response body as text:', textError);
				}
				return this.getFallback(photoUrl);
			}

			const text = result.choices?.[0]?.message?.content;
			console.log('Raw AI Photo URL Response Text:', text);

			if (!text) {
				console.error('No content in Groq Vision response (URL method)');
				return this.getFallback(photoUrl);
			}

			// Use the existing parseResponse, passing the photoUrl as the image source
			const details = this.parseResponse(text, photoUrl);

			if (!details.title || !details.startDate) {
				console.error('Missing required fields (title or startDate) after photo URL parsing');
				return this.getFallback(photoUrl);
			}

			console.log('Photo URL Details:', details);

			// await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 }); // Add caching if desired

			return details;
		} catch (error) {
			console.error('Photo URL parse error:', error);
			return this.getFallback(photoUrl);
		}
	}

	/**
	 * Parses event details from an uploaded photo using a vision model.
	 * @param dataUrl The base64 encoded image data URL.
	 * @param filename Optional filename for context.
	 * @param visitorTimezone Optional visitor timezone.
	 * @returns A promise resolving to the extracted event details object.
	 * @deprecated Use parseEventDetailsFromPhotoUrl instead. This method might fail due to Worker/Groq base64 handling.
	 */
	async parseEventDetailsFromPhotoBase64(dataUrl: string, filename?: string, visitorTimezone?: string) {
		if (!this.apiKey) {
			console.error('No API key available for photo analysis (Base64)');
			return this.getFallback(dataUrl);
		}

		// Use filename in cache key if available, otherwise hash part of dataUrl?
		// For simplicity, let's not cache photo analysis for now, as content might be the same but details differ.
		// If caching is desired, a hash of the dataUrl (excluding prefix) would be needed.
		// const cacheKey = `analysis:photo:${filename || dataUrl.substring(0, 50)}`;

		try {
			// No fetching needed, we have the data URL

			const currentYear = new Date().getFullYear();
			const currentTimezone = visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
			// Use the new photo-specific prompt template
			const processedPrompt = eventPhotoPromptTemplate
				.replace('{{CURRENT_YEAR}}', currentYear.toString())
				.replace('{{TIMEZONE}}', currentTimezone);

			// Prepare messages for Groq Vision API
			const messages = [
				{
					role: 'system',
					content: processedPrompt,
				},
				{
					role: 'user',
					content: [
						{
							type: 'text',
							// Simplify prompt: Remove filename context
							text: `Extract event details from the following image. Provide the response in the requested JSON format.`,
						},
						{
							type: 'image_url',
							image_url: {
								// Pass the base64 data URL directly
								url: dataUrl,
							},
						},
					],
				},
			];

			console.log('Sending photo to Groq Vision API...');
			let groqResponse: Response;
			try {
				groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
					method: 'POST',
					headers: {
						Authorization: 'Bearer ' + this.apiKey, // Explicitly construct the header string
						'Content-Type': 'application/json',
					},
					body: JSON.stringify({
						// Try the other vision model
						model: 'meta-llama/llama-4-maverick-17b-128e-instruct',
						messages: messages,
						temperature: 0.1,
						max_completion_tokens: 2048, // Explicitly set a higher token limit
						// response_format: { type: 'json_object' }, // Remove response_format forcing
					}),
				});
			} catch (fetchError) {
				console.error('!!! Groq Vision API fetch failed:', fetchError);
				// Log the specific fetch error
				if (fetchError instanceof Error) {
					console.error('Fetch Error Name:', fetchError.name);
					console.error('Fetch Error Message:', fetchError.message);
					console.error('Fetch Error Stack:', fetchError.stack);
				}
				return this.getFallback(dataUrl);
			}

			if (!groqResponse.ok) {
				const errorText = await groqResponse.text();
				console.error('Groq Vision API error:', errorText);
				// Attempt to return fallback with the original dataUrl as image
				return this.getFallback(dataUrl);
			}

			let result: Record<string, any>;
			try {
				result = (await groqResponse.json()) as Record<string, any>;
			} catch (jsonError) {
				console.error('!!! Failed to parse Groq Vision API JSON response:', jsonError);
				// Log the specific JSON parsing error
				if (jsonError instanceof Error) {
					console.error('JSON Parse Error Name:', jsonError.name);
					console.error('JSON Parse Error Message:', jsonError.message);
					console.error('JSON Parse Error Stack:', jsonError.stack);
				}
				// Attempt to read the response body as text for more context
				try {
					const errorBodyText = await groqResponse.text(); // Use the original response object
					console.error('Groq Response Body (Text):', errorBodyText);
				} catch (textError) {
					console.error('Could not read Groq response body as text:', textError);
				}
				return this.getFallback(dataUrl);
			}

			const text = result.choices?.[0]?.message?.content;
			console.log('Raw AI Photo Response Text:', text);

			if (!text) {
				console.error('No content in Groq Vision response');
				return this.getFallback(dataUrl);
			}

			// Use the existing parseResponse, passing the original dataUrl as the image source
			const details = this.parseResponse(text, dataUrl);

			if (!details.title || !details.startDate) {
				console.error('Missing required fields (title or startDate) after photo parsing');
				return this.getFallback(dataUrl);
			}

			console.log('Photo Details:', details);

			// No caching for photos for now
			// await this.kv.put(cacheKey, JSON.stringify(details), { expirationTtl: 86400 });

			return details;
		} catch (error) {
			console.error('Photo parse error:', error);
			return this.getFallback(dataUrl);
		}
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
	 * Main method to fetch content from a URL, parse it using AI, and extract event details.
	 * Uses caching to avoid re-parsing recently analyzed URLs.
	 * Handles specific parsers (like Instagram) before falling back to general AI parsing.
	 * @param url The URL of the event page to parse.
	 * @param visitorTimezone Optional: The IANA timezone string of the visitor (e.g., "America/Los_Angeles").
	 * @returns A promise resolving to the extracted event details object, or a fallback object on failure.
	 */
	async parseEventDetails(url: string, visitorTimezone?: string) {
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
				if (!parsedCache.title || !parsedCache.startDate || !parsedCache.image) {
					// Check for startDate now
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

			const currentYear = new Date().getFullYear();
			// Use visitor's timezone if provided, otherwise default to server's timezone
			const currentTimezone = visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
			const processedPrompt = eventPromptTemplate
				.replace('{{CURRENT_YEAR}}', currentYear.toString())
				.replace('{{TIMEZONE}}', currentTimezone);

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
							content: processedPrompt,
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
			console.log('Raw AI URL Response Text:', text); // Differentiate log
			if (!text) {
				console.error('No content in Groq URL response');
				return this.getFallback(image);
			}

			// Pass the potentially extracted metadata image to parseResponse
			const details = this.parseResponse(text, image);

			if (!details.title || !details.startDate) {
				// Check startDate instead of date
				console.error('Missing required fields (title or startDate) after parsing');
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

			// Process Date and Time using refined helpers
			const { startDate, endDate, displayDate } = this._processDateInfo(data.date);
			const { startTime, endTime, displayTime, isAllDay } = this._processTimeInfo(data.time);

			// Calculate SortDateTime
			const sortDateTime = startDate
				? `${startDate}T${startTime ? dayjs(startTime, 'hh:mm A').format('HH:mm:ss') : '00:00:00'}`
				: '9999-12-31T00:00:00';

			// Generate Map Link
			const location = data.location || 'Location Unknown';
			const isPhysical = data.is_physical_location === true;
			// Ensure mapLink is string | undefined
			const mapLink =
				location && isPhysical ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}` : undefined;

			return {
				title: data.title || 'Untitled Event',
				date: displayDate,
				time: displayTime,
				location,
				mapLink,
				description: data.description || 'No description available',
				accessibility_caption: data.accessibility_caption || '',
				price: data.price || 'Price not specified',
				organizer: data.organizer || 'Organizer not specified',
				// Ensure image is string | undefined
				image: image || this.extractImageUrl(text) || undefined,

				// Include structured data from helpers
				startDate,
				endDate,
				startTime,
				endTime,
				sortDateTime,
				// Extract timezone from AI response, fallback to undefined if null/missing
				timezone: data.timezone || undefined,
			};
		} catch (error) {
			console.error('Error during parseResponse processing:', error);
			return {
				...this.getFallback(image), // Ensure fallback includes necessary fields
				sortDateTime: '9999-12-31T23:59:59',
			};
		}
	}

	/**
	 * Processes the date object from the AI response.
	 */
	private _processDateInfo(dateData: any): { startDate?: string; endDate?: string; displayDate: string } {
		let startDate: string | undefined = undefined;
		let endDate: string | undefined = undefined;
		let displayDate = 'Date TBD';

		if (!dateData) return { displayDate }; // Return default if no date data

		try {
			if (dateData.type === 'single' && dateData.start) {
				const parsedStart = dayjs(dateData.start);
				if (parsedStart.isValid()) {
					startDate = parsedStart.format('YYYY-MM-DD');
					displayDate = parsedStart.format('ddd, MMM D, YYYY');
				}
			} else if (dateData.type === 'range' && dateData.start && dateData.end) {
				const parsedStart = dayjs(dateData.start);
				const parsedEnd = dayjs(dateData.end);
				// Ensure both dates are valid and end is not before start
				if (parsedStart.isValid() && parsedEnd.isValid() && !parsedEnd.isBefore(parsedStart, 'day')) {
					startDate = parsedStart.format('YYYY-MM-DD');
					endDate = parsedEnd.format('YYYY-MM-DD');
					const displayStart = parsedStart.format('ddd, MMM D, YYYY');
					const displayEnd = parsedEnd.format('ddd, MMM D, YYYY');
					// If it's a single day range, just show one date
					displayDate = displayStart === displayEnd ? displayStart : `${displayStart} - ${displayEnd}`;
				} else if (parsedStart.isValid()) {
					// Fallback if end date is invalid/before start
					startDate = parsedStart.format('YYYY-MM-DD');
					displayDate = parsedStart.format('ddd, MMM D, YYYY');
				}
			} else if (dateData.type === 'series' && Array.isArray(dateData.dates) && dateData.dates.length > 0) {
				const firstDate = dayjs(dateData.dates[0]);
				if (firstDate.isValid()) {
					startDate = firstDate.format('YYYY-MM-DD');
					displayDate = `${firstDate.format('ddd, MMM D, YYYY')} (Series)`;
				}
			}
		} catch (error) {
			console.error('Error processing date info:', error, dateData);
		}
		return { startDate, endDate, displayDate };
	}

	/**
	 * Processes the time object from the AI response.
	 */
	private _processTimeInfo(timeData: any): { startTime?: string; endTime?: string; displayTime: string; isAllDay: boolean } {
		let startTime: string | undefined = undefined;
		let endTime: string | undefined = undefined;
		let displayTime = 'No specific time';
		let isAllDay = true; // Assume all-day unless a specific time is found

		if (!timeData) return { displayTime, isAllDay };

		// Attempt to parse start and end times upfront
		const parsedStart = timeData.start ? this.parseAndFormatSingleTime(timeData.start) : null;
		const parsedEnd = timeData.end ? this.parseAndFormatSingleTime(timeData.end) : null;
		let processedTime = false; // Flag to track if any valid time was processed

		try {
			const type = timeData.type;

			if (type === 'single' && parsedStart) {
				startTime = parsedStart.formatted;
				displayTime = startTime;
				processedTime = true;
				// Check for valid end time that is after start
				if (parsedEnd && parsedEnd.time.isAfter(parsedStart.time)) {
					endTime = parsedEnd.formatted;
					if (endTime !== startTime) {
						// Only update display if end time is different
						displayTime = `${startTime} - ${endTime}`;
					}
				}
			} else if (type === 'range' && parsedStart && parsedEnd) {
				// Check validity and ensure end is chronologically after start
				if (parsedEnd.time.isAfter(parsedStart.time)) {
					startTime = parsedStart.formatted;
					endTime = parsedEnd.formatted;
					displayTime = startTime === endTime ? startTime : `${startTime} - ${endTime}`;
					processedTime = true;
				} else {
					// Fallback to just start time if end is invalid/not after
					startTime = parsedStart.formatted;
					displayTime = startTime;
					processedTime = true;
				}
			} else if (type === 'multiple' && Array.isArray(timeData.times) && timeData.times.length > 0) {
				// Try parsing the first time in the series
				const firstTime = this.parseAndFormatSingleTime(timeData.times[0]);
				if (firstTime) {
					startTime = firstTime.formatted;
					displayTime = `${firstTime.formatted} (Multiple Times)`;
					processedTime = true;
				}
			} else if (!type && typeof timeData === 'string') {
				// Handle plain string fallback if type is missing
				const parsedTime = this.parseAndFormatSingleTime(timeData);
				if (parsedTime) {
					startTime = parsedTime.formatted;
					displayTime = parsedTime.formatted;
					processedTime = true;
				}
			}

			// Update isAllDay based on whether any valid time was found
			isAllDay = !processedTime;
		} catch (error) {
			console.error('Error processing time info:', error, timeData);
		}
		return { startTime, endTime, displayTime, isAllDay };
	}

	/**
	 * Helper to parse and format a single time string consistently.
	 * Returns null if invalid.
	 * Returns object with formatted string and original dayjs object.
	 */
	private parseAndFormatSingleTime(timeStr: string): { formatted: string; time: dayjs.Dayjs } | null {
		if (!timeStr || !timeStr.trim() || timeStr.toLowerCase() === 'no specific time') return null;

		// Use the class constant
		const parsedTime = dayjs(timeStr, EventParserService.TIME_PARSE_FORMATS, true); // Use strict parsing

		if (parsedTime.isValid()) {
			// Format consistently to hh:mm A
			return { formatted: parsedTime.format('hh:mm A'), time: parsedTime };
		}

		return null;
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
	 * Public method specifically for testing the text decoding functionality.
	 * Applies the same decoding logic used internally.
	 * @param text The text string to decode.
	 * @returns The decoded text string.
	 */
	testDecodeText(text: string): string {
		return this.decodeAllEscapes(text);
	}

	/**
	 * Get default fallback values when parsing fails. Accepts an optional image URL/Data URL.
	 * Returns image as string | undefined.
	 */
	private getFallback(image: string | null = null) {
		// Determine if the fallback title should indicate URL or Photo failure
		const isPhoto = image?.startsWith('data:image');
		const title = isPhoto ? 'Unable to Parse Photo' : 'Unable to Parse Event URL';

		return {
			title: title,
			date: 'Date TBD',
			time: 'No specific time',
			location: 'Location Unknown',
			description: 'No description available',
			price: 'Price not specified',
			organizer: 'Organizer not specified',
			image: image || undefined, // Return undefined instead of null
			accessibility_caption: '',
			// Ensure fallback includes new fields
			startDate: undefined,
			endDate: undefined,
			startTime: undefined,
			endTime: undefined,
			sortDateTime: '9999-12-31T23:59:59',
		};
	}

	/**
	 * Extract image URL from AI response text.
	 * Returns string | undefined.
	 */
	private extractImageUrl(text: string): string | undefined {
		// Check for direct image property
		const imageMatch = text.match(/"image":\s*"([^"]*)"/);
		if (imageMatch && imageMatch[1]) {
			return imageMatch[1];
		}

		// Check if this might be Instagram data with a nested media object
		const originalText = text.replace(/\\"/g, '"'); // Fix potential escaping issues
		const mediaMatch = originalText.match(/"media":\s*\[\s*{\s*"type":\s*"[^"]*",\s*"url":\s*"([^"]*)"/);
		if (mediaMatch && mediaMatch[1]) {
			return mediaMatch[1];
		}

		return undefined; // Return undefined instead of null
	}
}
