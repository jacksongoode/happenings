import type { KVNamespace } from "@cloudflare/workers-types";

export class FaviconService {
	constructor(private kv: KVNamespace) {}

	/**
	 * Gets a favicon URL for a domain, checking KV cache first.
	 * Returns null if not in cache.
	 */
	async getFaviconUrl(domain: string): Promise<string | null> {
		if (!domain) return null;
		const normalizedDomain = domain.toLowerCase();
		return await this.kv.get(`favicon_url:${normalizedDomain}`);
	}

	/**
	 * Extracts the best possible favicon URL from HTML content.
	 */
	extractFaviconFromHtml(html: string, baseUrl: string): string | null {
		try {
			// Look for high-quality icons first (apple-touch-icon, large icons)
			const patterns = [
				/<link[^>]*rel=["'](?:apple-touch-icon|icon)["'][^>]*href=["']([^"']+)["'][^>]*sizes=["'](?:192x192|180x180|152x152|144x144|120x120|114x114|76x76|72x72)["']/i,
				/<link[^>]*rel=["']apple-touch-icon["'][^>]*href=["']([^"']+)["']/i,
				/<link[^>]*rel=["']icon["'][^>]*href=["']([^"']+)["']/i,
				/<link[^>]*rel=["'](?:shortcut )?icon["'][^>]*href=["']([^"']+)["']/i,
			];

			for (const pattern of patterns) {
				const match = html.match(pattern);
				if (match?.[1]) {
					try {
						return new URL(match[1], baseUrl).href;
					} catch (e) {
						// Ignore invalid URLs
					}
				}
			}
		} catch (e) {
			console.warn("Favicon extraction failed:", e);
		}
		return null;
	}

	/**
	 * Stores a discovered favicon URL for a domain in KV.
	 */
	async storeFaviconUrl(domain: string, url: string): Promise<void> {
		if (!domain || !url) return;
		const normalizedDomain = domain.toLowerCase();
		// Store for 30 days
		await this.kv.put(`favicon_url:${normalizedDomain}`, url, {
			expirationTtl: 2592000,
		});
	}
}
