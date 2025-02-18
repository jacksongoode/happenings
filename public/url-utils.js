// Import normalize-url from CDN
import normalizeUrl from 'https://cdn.jsdelivr.net/npm/normalize-url@8.0.1/+esm';

export const normalizeInstagramUrl = (url) => {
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

export const normalizeEventUrl = (url) => {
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

export const isValidUrl = (url) => {
    try {
        new URL(url);
        return true;
    } catch {
        return false;
    }
};

export const compareUrls = (url1, url2) => {
    try {
        return normalizeEventUrl(url1) === normalizeEventUrl(url2);
    } catch {
        return false;
    }
};

export const getDomain = (url) => {
    return new URL(normalizeEventUrl(url)).hostname;
};

export const getFavicon = (url, size = 32) => {
    const domain = getDomain(url);
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}`;
};