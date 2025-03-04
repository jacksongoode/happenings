import normalizeUrl from "normalize-url";

const URL_NORMALIZATION_OPTIONS = {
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
};

const safeUrlOperation = (operation) => {
    try {
        return operation();
    } catch {
        return null;
    }
};

export const normalizeInstagramUrl = (url) => {
    const urlObj = safeUrlOperation(() => new URL(url));
    if (!urlObj || !urlObj.hostname.includes('instagram.com')) return url;

    const match = urlObj.pathname.match(/\/p\/([^\/]+)/);
    return match ? `https://instagram.com/p/${match[1]}` : url;
};

export const normalizeEventUrl = (url) => {
    const instagramUrl = normalizeInstagramUrl(url);
    return normalizeUrl(instagramUrl, URL_NORMALIZATION_OPTIONS);
};

export const isValidUrl = (url) => {
    return safeUrlOperation(() => {
        new URL(url);
        return true;
    }) ?? false;
};

export const compareUrls = (url1, url2) => {
    return safeUrlOperation(() => normalizeEventUrl(url1) === normalizeEventUrl(url2)) ?? false;
};

export const getDomain = (url) => {
    return safeUrlOperation(() => new URL(normalizeEventUrl(url)).hostname) ?? '';
};

export const getFavicon = (url, size = 32) => {
    const domain = getDomain(url);
    return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}` : '';
};

// Sleep for a given number of milliseconds
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A generic retry wrapper for async functions
export const withRetries = async (fn, retries = 3, delay = 1000) => {
    let lastError;
    for (let attempt = 0; attempt < retries; attempt++) {
        try {
            return await fn();
        } catch (error) {
            lastError = error;
            if (attempt < retries - 1) {
                await sleep(delay);
            }
        }
    }
    throw lastError;
};