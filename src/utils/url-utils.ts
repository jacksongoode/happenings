import normalizeUrl from 'normalize-url';

export const normalizeInstagramUrl = (url: string): string => {
	try {
		const urlObj = new URL(url);
		if (!urlObj.hostname.includes('instagram.com')) return url;

		// Match pattern: any/p/POST_ID to just p/POST_ID
		const match = urlObj.pathname.match(/\/p\/([^\/]+)/);
		if (match) return `https://instagram.com/p/${match[1]}`;

		return url;
	} catch {
		return url;
	}
};

export const normalizeEventUrl = (url: string) => {
	// First normalize Instagram URLs if applicable
	const instagramUrl = normalizeInstagramUrl(url);

	// Then apply general URL normalization
	return normalizeUrl(instagramUrl, {
		stripHash: true,
		stripWWW: true,
		removeQueryParameters: [
			/^utm_/i,
			'fbclid',
			'gclid',
			'dclid',
			'gbraid',
			'mc_cid',
			'mc_eid',
			'_ga',
			'ref',
			'source',
			'campaign',
			'medium'
		],
		forceHttps: true,
		stripProtocol: false,
		removeTrailingSlash: true,
		removeSingleSlash: true,
		sortQueryParameters: true,
	});
};

export const isValidUrl = (url: string): boolean => {
	try {
		new URL(url);
		return true;
	} catch {
		return false;
	}
};

export const isInstagramUrl = (url: string) => {
	try {
		const { hostname } = new URL(url);
		return hostname.replace('www.', '') === 'instagram.com';
	} catch {
		return false;
	}
};

export const compareUrls = (url1: string, url2: string): boolean => {
	try {
		return normalizeEventUrl(url1) === normalizeEventUrl(url2);
	} catch {
		return false;
	}
};
