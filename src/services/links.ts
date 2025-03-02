import { normalizeEventUrl, isValidUrl, compareUrls } from '../utils/url-utils';

export interface LinkEntry {
  url: string;
  details?: {
    title: string;
    date: string;
    time: string;
    location: string;
    organizer: string;
    description: string;
    price: string;
    image?: string;
    accessibility_caption?: string;
  };
}

export class KVLinkService {
  constructor(private kv: KVNamespace) {}

  async getLinks(): Promise<LinkEntry[]> {
    try {
      const data = await this.kv.get('links', 'json');
      return Array.isArray(data) ? data : [];
    } catch (error) {
      console.error('Error getting links:', error);
      return [];
    }
  }

  async addLink(url: string): Promise<LinkEntry[]> {
    try {
      if (!isValidUrl(url)) {
        throw new Error('Invalid URL format');
      }

      const normalizedUrl = normalizeEventUrl(url);
      const entries = await this.getLinks();

      // Check for duplicates using the compareUrls function
      if (!entries.some(entry => compareUrls(entry.url, normalizedUrl))) {
        entries.push({ url: normalizedUrl });
        await this.kv.put('links', JSON.stringify(entries));
      }
      return entries;
    } catch (error) {
      console.error('Error adding link:', error);
      throw error;
    }
  }

  async updateLinkDetails(url: string, details: LinkEntry['details']): Promise<LinkEntry[]> {
    try {
      if (!isValidUrl(url)) {
        throw new Error('Invalid URL format');
      }

      const entries = await this.getLinks();
      const normalizedInputUrl = normalizeEventUrl(decodeURIComponent(url));
      const entry = entries.find(e => compareUrls(e.url, normalizedInputUrl));

      if (!entry) {
        throw new Error('Link not found');
      }

      // Validate required fields
      if (!details || !details.title || !details.date) {
        console.error('Invalid details for update:', details);
        throw new Error('Invalid event details');
      }

      // Update the entry with the new details
      entry.details = details;
      await this.kv.put('links', JSON.stringify(entries));
      return entries;
    } catch (error) {
      console.error('Error updating link details:', error);
      throw error;
    }
  }

  async deleteLink(url: string): Promise<LinkEntry[]> {
    try {
      if (!isValidUrl(url)) {
        throw new Error('Invalid URL format');
      }

      const entries = await this.getLinks();
      const normalizedInputUrl = normalizeEventUrl(decodeURIComponent(url));
      const filtered = entries.filter(entry => !compareUrls(entry.url, normalizedInputUrl));

      if (filtered.length !== entries.length) {
        await this.kv.put('links', JSON.stringify(filtered));
        // Use the normalized URL for cache key
        const cacheKey = `analysis:${normalizedInputUrl}`;
        await this.kv.delete(cacheKey);
      }

      return filtered;
    } catch (error) {
      console.error('Error deleting link:', error);
      throw error;
    }
  }

  async clearAll(): Promise<LinkEntry[]> {
    try {
      const links = await this.getLinks();
      // Delete the main links list
      await this.kv.delete('links');
      // Delete all analysis cache entries
      const deletePromises = links.map(link =>
        this.kv.delete(`analysis:${link.url}`)
      );
      await Promise.all(deletePromises);
      return [];
    } catch (error) {
      console.error('Error clearing all:', error);
      throw error;
    }
  }
}