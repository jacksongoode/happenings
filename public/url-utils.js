// Import normalize-url from CDN
import normalizeUrl from 'https://cdn.jsdelivr.net/npm/normalize-url@8.0.1/+esm';

export const normalizeEventUrl = (url) =>
    normalizeUrl(url, {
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