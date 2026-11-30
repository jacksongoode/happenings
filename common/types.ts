export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";

export type RecurrenceInfo = {
	frequency: RecurrenceFrequency;
	interval?: number; // default 1 (e.g. 2 = every other week)
	days?: string[]; // iCal weekday codes: MO, TU, WE, TH, FR, SA, SU
	until?: string; // YYYY-MM-DD
	count?: number; // total number of occurrences
	humanReadable: string; // e.g. "Every Tuesday at 7:00 PM until Dec 31"
};

// Define structure for happening entries used across client and server
export type EntryDetails = {
	title?: string;
	date?: string; // Display date (e.g., "Fri, Jul 19, 2024" or range)
	time?: string; // Display time (e.g., "7:00 PM" or range)
	location_title?: string; // Venue or place name only
	location?: string; // Full address for Google Maps
	description?: string;
	price?: string;
	organizer?: string;
	accessibility_caption?: string;
	image?: string; // Original image URL from source (if available)
	url?: string; // The primary URL for the event (could be the source URL or the R2 image URL)
	palette?: string[]; // 2 sampled hex colors — the photo's permanent favicon orb
	mapLink?: string; // Added for Google Maps link
	sortDateTime?: string; // ISO 8601 format for reliable sorting
	isPhysicalLocation?: boolean; // Whether the event has a physical location

	// Add specific, parseable date/time fields
	startDate?: string; // YYYY-MM-DD
	endDate?: string; // YYYY-MM-DD (only if range)
	startTime?: string; // HH:mm A (e.g., "07:30 PM") or HH:mm (24hr)
	endTime?: string; // HH:mm A or HH:mm (only if range or specific duration)
	timezone?: string; // IANA zone (e.g. "America/Los_Angeles") or fixed offset ("-07:00")

	// Repeating events
	isRepeating?: boolean;
	isEvent?: boolean;
	via?: string; // label of the subscription that added it
	icon?: string; // shown instead of the site favicon
	recurrence?: RecurrenceInfo;
	rrule?: string; // iCal RRULE, generated server-side at parse time

	hashtags?: string[]; // Added for Instagram parser
	mentions?: string[]; // Added for Instagram parser
	user?: { username?: string }; // Added for Instagram parser
	error?: string; // Added for error handling in parsers
};

export type LinkEntry = {
	id: string; // Add unique identifier
	url: string; // Normalized URL as the key
	details: EntryDetails | null; // Details can be null initially or if parsing fails
	tempPalette?: string[]; // Local favicon orb (2 dominant colors) while upload/analysis is in flight
	updatedAt?: string; // ISO timestamp from DB
};

// Define User structure if shared (adjust as needed)
export type User = {
	id?: string; // Optional user ID
	username: string;
	isAuthenticated: boolean;
};
