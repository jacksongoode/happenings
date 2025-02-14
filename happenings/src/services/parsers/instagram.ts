import { LinkEntry } from '../links';

export class InstagramParser {
	parse(jsonData: Record<string, any>): LinkEntry['details'] {
		const postData = jsonData.graphql?.shortcode_media;
		const caption = postData?.edge_media_to_caption?.edges[0]?.node?.text || '';
		const altText = postData?.accessibility_caption || '';

		// Extract timestamp and convert to date
		const timestamp = postData?.taken_at_timestamp;
		const eventDate = timestamp ? new Date(timestamp * 1000) : null;

		// Try to find time patterns in caption
		const timeMatch = caption.match(/(\d{1,2}:\d{2}\s*[AP]M)/i);

		return {
			title: this.extractTitle(caption, altText),
			date: eventDate?.toISOString().split('T')[0] || 'Date TBD',
			time: timeMatch ? timeMatch[0].toUpperCase() : 'No specific time',
			location: this.extractLocation(caption),
			description: this.cleanDescription(caption),
			price: this.extractPrice(caption),
			organizer: this.extractOrganizer(postData),
		};
	}

	private extractTitle(caption: string, altText: string): string {
		const firstLine = caption.split('\n')[0];
		if (firstLine.length > 10 && firstLine.length < 50) return firstLine;
		if (altText) return altText.split('.').slice(0, 2).join(' ');
		return 'Instagram Event';
	}

	private extractLocation(caption: string): string {
		const locationMatch = caption.match(/📍([^\n]+)/) || caption.match(/Location: ([^\n]+)/i);
		return locationMatch?.[1]?.trim() || 'Location TBD';
	}

	private extractPrice(caption: string): string {
		const priceMatch = caption.match(/(?:Price|Cost):?\s*([$\d\-–]+)/i);
		return priceMatch?.[1] || 'Price not specified';
	}

	private cleanDescription(caption: string): string {
		return caption.split('\n').slice(1).join(' ').replace(/#\w+/g, '').substring(0, 200);
	}

	private extractOrganizer(postData: any): string {
		return postData?.owner?.username ? `@${postData.owner.username}` : 'Organizer not specified';
	}
}
