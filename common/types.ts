// Define structure for happening entries used across client and server
export type EntryDetails = {
	title?: string;
	date?: string; // Consider ISO 8601 format YYYY-MM-DD
	time?: string;
	location?: string;
	description?: string;
	price?: string;
	organizer?: string;
	accessibility_caption?: string;
	image?: string;
	mapLink?: string; // Added for Google Maps link
	sortDateTime?: string; // ISO 8601 format for reliable sorting
	hashtags?: string[]; // Added for Instagram parser
	mentions?: string[]; // Added for Instagram parser
	user?: { username?: string }; // Added for Instagram parser
	error?: string; // Added for error handling in parsers
	// Add other fields as needed
};

export type LinkEntry = {
	url: string; // Normalized URL as the key
	details: EntryDetails | null; // Details can be null initially or if parsing fails
	// Add metadata like addedAt, updatedAt if needed
};

// Define User structure if shared (adjust as needed)
export type User = {
	id: string; // e.g., username or a UUID
	username: string;
	isAuthenticated: boolean;
}; 