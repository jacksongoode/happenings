const API = {
    async request(endpoint, options = {}, retries = 3) {
        // Add default headers for JSON content
        const defaultOptions = {
            headers: {
                'Content-Type': 'application/json',
            },
        };

        // Merge options
        options = { ...defaultOptions, ...options };

        try {
            const res = await fetch(`/api/${endpoint}`, options);
            if (!res.ok) {
                // Handle 429 Too Many Requests specifically
                if (res.status === 429) {
                    const retryAfter = res.headers.get('Retry-After') || 1;
                    if (retries > 0) {
                        await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
                        return this.request(endpoint, options, retries - 1);
                    }
                }

                const error = await res.json();
                throw new Error(error.details || 'Request failed');
            }
            return await res.json();
        } catch (error) {
            if (retries > 0 && error.name === 'TypeError') {
                // Only retry on network errors
                await new Promise(resolve => setTimeout(resolve, 1000));
                return this.request(endpoint, options, retries - 1);
            }
            throw error;
        }
    },

    get: async (retries = 3) => {
        try {
            return await API.request('links');
        } catch (error) {
            if (retries > 0) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                return API.get(retries - 1);
            }
            throw error;
        }
    },
    post: (url) => API.request('links', {
        method: 'POST',
        body: JSON.stringify({ url })
    }),
    delete: async (url) => {
        const encodedUrl = encodeURIComponent(url);
        const response = await API.request('links', {
            method: 'DELETE',
            body: JSON.stringify({ url: encodedUrl })
        });

        if (!response.success && !response.entries) {
            throw new Error(response.error || 'Failed to delete link');
        }

        return response;
    },
    analyze: async (url) => {
        const response = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url })
        });
        const data = await response.json();
        if (!data.success) {
            throw new Error(data.error || 'Analysis failed');
        }
        return data.entries;
    },
    clearAll: () => API.request('links/clear', { method: 'POST' }),
    forceClear: () => API.request('links/force-clear', { method: 'POST' })
};

function createLocalDate(dateStr) {
    const [year, month, day] = dateStr.split('-').map(Number);
    return new Date(year, month - 1, day); // Create date in local timezone
}

const UI = {
    _statusTimeout: null,

    renderEventCard(entry) {
        const url = typeof entry.url === 'string' ? entry.url : entry.url?.url;
        if (!url) return '';

        const faviconUrl = UrlUtils.getFavicon(url);
        const details = entry.details || {};
        const isLoading = !entry.details;
        const loadingClass = isLoading ? 'loading' : '';

        // Helper function for loading states with specific widths
        const loadingField = (content, width = '180px') => isLoading ?
            `<div class="loading-placeholder meta-placeholder" style="width: ${width}"></div>` : content;

        const location = details.location || 'Location TBD';
        const mapLink = location !== 'Location TBD' 
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`
            : '';
        const locationDisplay = mapLink 
            ? `<a href="${mapLink}" target="_blank" rel="noopener noreferrer">${location}</a>`
            : location;

        return `
            <li class="linkItem ${loadingClass}" data-url="${encodeURIComponent(url)}">
                <div class="linkContent" onclick="UI.handleItemClick(event, '${encodeURIComponent(url)}')">
                    <div class="linkDetails">
                        <h3>${isLoading ?
                            '<div class="loading-placeholder title-placeholder"></div>' :
                            (details.title || new URL(url).hostname)}</h3>
                        <div class="eventMeta">
                            ${loadingField(details.date !== 'Date TBD' ? `<span>${details.date}</span> • ` : '')}
                            ${loadingField(details.time !== 'No specific time' ? `<span>${details.time}</span> • ` : '')}
                            ${loadingField(`<span>${details.location?.split(',')[0] || 'Location TBD'}</span>`)}
                        </div>
                    </div>
                    <div class="buttonGroup">
                        <img src="${faviconUrl}" alt="" class="favicon">
                        <button onclick="handleDelete('${url}')">×</button>
                    </div>
                </div>
                <div class="expandedDetails">
                    ${!isLoading ? `
                        ${details.date ? `
                            <div class="info-row">
                                <label>Date</label>
                                <span>${details.date}</span>
                            </div>
                        ` : ''}
                        ${details.time ? `
                            <div class="info-row">
                                <label>Time</label>
                                <span>${details.time}</span>
                            </div>
                        ` : ''}
                        ${details.location ? `
                            <div class="info-row">
                                <label>Location</label>
                                <span>${locationDisplay}</span>
                            </div>
                        ` : ''}
                        ${details.price ? `
                            <div class="info-row">
                                <label>Price</label>
                                <span>${details.price}</span>
                            </div>
                        ` : ''}
                        ${details.organizer ? `
                            <div class="info-row">
                                <label>Organizer</label>
                                <span>${details.organizer}</span>
                            </div>
                        ` : ''}
                        ${details.description ? `
                            <div class="info-row">
                                <label>Details</label>
                                <span>${details.description}</span>
                            </div>
                        ` : ''}
                    ` : `
                        <div class="loading-state">
                            <div class="loading-placeholder" style="width: 70%"></div>
                            <div class="loading-placeholder" style="width: 85%"></div>
                            <div class="loading-placeholder" style="width: 60%"></div>
                        </div>
                    `}
                    <div class="info-row">
                        <label>URL</label>
                        <a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>
                    </div>
                </div>
            </li>
        `;
    },

    updateList(entries) {
        // Separate dated and undated entries
        const datedEntries = [];
        const undatedEntries = [];

        entries.forEach(entry => {
            if (entry.details?.date && entry.details.date !== 'Date TBD') {
                datedEntries.push(entry);
            } else {
                undatedEntries.push(entry);
            }
        });

        // Sort dated entries by date
        datedEntries.sort((a, b) => {
            const dateA = createLocalDate(a.details.date);
            const dateB = createLocalDate(b.details.date);
            return dateA - dateB;
        });

        const list = document.getElementById('linkList');
        let currentDate = null;
        let html = '';

        // Render dated entries with dividers
        datedEntries.forEach(entry => {
            try {
                const eventDate = createLocalDate(entry.details.date);
                const dateStr = eventDate.toDateString();

                // Add a divider if this is a new date
                if (dateStr !== currentDate) {
                    html += `
                        <div class="day-divider">
                            <span class="day-label">${eventDate.toLocaleDateString(undefined, {
                                weekday: 'long',
                                month: 'long',
                                day: 'numeric',
                                year: eventDate.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined
                            })}</span>
                        </div>
                    `;
                    currentDate = dateStr;
                }

                html += this.renderEventCard(entry);
            } catch (error) {
                console.error('Error rendering dated entry:', error);
            }
        });

        // Add undated entries section if there are any
        if (undatedEntries.length > 0) {
            html += `
                <div class="day-divider">
                    <span class="day-label">Undated Events</span>
                </div>
            `;

            undatedEntries.forEach(entry => {
                try {
                    html += this.renderEventCard(entry);
                } catch (error) {
                    console.error('Error rendering undated entry:', error);
                }
            });
        }

        list.innerHTML = html;

        // Update clear all button visibility
        const clearAllBtn = document.getElementById('clearAllBtn');
        if (clearAllBtn) {
            clearAllBtn.style.display = entries.length ? 'block' : 'none';
        }
    },

    handleItemClick(event, url) {
        const listItem = document.querySelector(`[data-url="${url}"]`);
        if (!listItem) return;

        const detailsElement = listItem.querySelector('.expandedDetails');
        if (!detailsElement) return;

        // Prevent click from triggering if clicking delete button
        if (event.target.closest('.buttonGroup')) return;

        const wasVisible = detailsElement.classList.contains('visible');

        // Hide all other details first
        document.querySelectorAll('.expandedDetails.visible').forEach(el => {
            if (el !== detailsElement) el.classList.remove('visible');
        });

        // Toggle this one
        detailsElement.classList.toggle('visible', !wasVisible);
    },

    showStatusMessage(message, isError = false) {
        const statusBar = document.getElementById('statusBar');
        if (!statusBar) return;

        clearTimeout(this._statusTimeout);

        statusBar.textContent = message;
        statusBar.classList.toggle('error', isError);
        statusBar.classList.add('visible');

        this._statusTimeout = setTimeout(() => {
            statusBar.classList.remove('visible');
        }, 3000);
    },

    showError(message) {
        this.showStatusMessage(message, true);
    },

    toggleLoading(element, isLoading) {
        element.classList.toggle('loading', isLoading);
    },

    clearInput() {
        document.getElementById('linkInput').value = '';
    },

    async refreshList() {
        try {
            const entries = await API.get();
            this.updateList(entries);
        } catch (error) {
            console.error('Failed to refresh list:', error);
            this.showError('Failed to refresh event list');
        }
    }
};

const Theme = {
    toggle() {
        const html = document.documentElement;
        const themeToggle = document.getElementById('themeToggle');
        const currentTheme = html.getAttribute('data-theme');
        const newTheme = currentTheme === 'light' ? 'dark' : 'light';

        // Update theme
        html.setAttribute('data-theme', newTheme);
        localStorage.setItem('theme', newTheme);

        // Update button icon
        themeToggle.textContent = newTheme === 'light' ? '🌙' : '☀️';
    },

    init() {
        const savedTheme = localStorage.getItem('theme') || 'light';
        const themeToggle = document.getElementById('themeToggle');

        document.documentElement.setAttribute('data-theme', savedTheme);
        themeToggle.textContent = savedTheme === 'light' ? '🌙' : '☀️';
        themeToggle.onclick = Theme.toggle;
    }
};

// Add new parser handling structure
const Parsers = {
    getParser(url) {
        try {
            const { hostname } = new URL(url);
            return hostname.includes('instagram.com') ? 'instagram' : 'default';
        } catch {
            return 'default';
        }
    },

    applyParser(parserType, data) {
        switch(parserType) {
            case 'instagram':
                return this.instagramParser(data);
            default:
                return this.defaultParser(data);
        }
    },

    instagramParser: (jsonData) => {
        // Simplified version of the backend parser
        const caption = jsonData.caption?.text || '';
        return {
            title: caption.split('\n')[0] || 'Instagram Event',
            date: jsonData.taken_at ? new Date(jsonData.taken_at * 1000).toISOString().split('T')[0] : 'Date TBD',
            location: (caption.match(/📍([^\n]+)/) || [])[1] || 'Location TBD'
        };
    },

    defaultParser: (document) => {
        // Existing default parsing logic
    }
};

// Updated URL validation function
function isValidUrl(url) {
    try {
        // Add https:// if missing
        const fullUrl = url.startsWith('http') ? url : `https://${url}`;
        new URL(fullUrl);
        return true;
    } catch {
        return false;
    }
}

// Add input validation handler
function handleInputValidation() {
    const input = document.getElementById('linkInput');
    const submitBtn = document.querySelector('form button[type="submit"]');
    if (!input || !submitBtn) return;

    submitBtn.disabled = !isValidUrl(input.value.trim());
}

// Update the analysis flow to use parsers
async function handleSubmit(e) {
    e.preventDefault();
    const submitBtn = document.querySelector('form button[type="submit"]');
    if (submitBtn.disabled) return;

    let url = document.getElementById('linkInput').value.trim();

    // Add https:// if missing
    if (!url.startsWith('http')) {
        url = `https://${url}`;
    }

    if (!url) return;

    try {
        // First add the link and update UI immediately
        const entries = await API.post(url);
        UI.updateList(entries);
        UI.clearInput();
        UI.showStatusMessage('Analyzing event details...');

        // Modified analysis call
        try {
            const parserType = Parsers.getParser(url);
            const parser = Parsers.applyParser(parserType, url);
            // Update API.analyze to pass parser information
            const updatedEntries = await API.analyze(url);
            UI.updateList(updatedEntries);
            UI.showStatusMessage('Analysis complete');
        } catch (error) {
            UI.showError(error.message);
            // Always refresh the list when analysis fails
            await UI.refreshList();
        }
    } catch (error) {
        UI.showError(error.message);
    }
}

async function handleDelete(url) {
    try {
        UI.showStatusMessage('Deleting event...');
        const response = await API.delete(url);

        if (response.entries) {
            UI.updateList(response.entries);
            UI.showStatusMessage('Event deleted');
        } else {
            console.error('No entries returned after deletion');
            await UI.refreshList();
        }
    } catch (error) {
        UI.showError(error.message);
        await UI.refreshList();
    }
}

// Replace the existing clearAllBtn onclick handler with this function
async function handleClearAll() {
    const btn = document.getElementById('clearAllBtn');
    if (!confirm('Are you sure you want to clear all events?')) return;

    try {
        UI.toggleLoading(btn, true);
        UI.showStatusMessage('Clearing all links...');
        const entries = await API.clearAll();
        UI.updateList(entries);
        UI.showStatusMessage('All links cleared');
    } catch (error) {
        UI.showError(error.message);
    } finally {
        UI.toggleLoading(btn, false);
    }
}

// Add new handler function
async function handleForceClear() {
    if (!confirm('WARNING: This will completely reset the database!\nAre you absolutely sure?')) return;
    const btn = document.getElementById('forceClearBtn');

    try {
        UI.toggleLoading(btn, true);
        UI.showStatusMessage('Nuclear option engaged...');
        await API.forceClear();
        UI.showStatusMessage('Database obliterated');
        UI.updateList([]);
    } catch (error) {
        UI.showError(error.message);
    } finally {
        UI.toggleLoading(btn, false);
    }
}

async function handlePaste() {
    const input = document.getElementById('linkInput');

    try {
        // Modern browsers with Clipboard API support
        if (navigator.clipboard?.readText) {
            const text = await navigator.clipboard.readText();
            handlePastedText(text);
            return;
        }

        // Fallback for Firefox and older browsers
        const pasteField = document.createElement('textarea');
        pasteField.style.position = 'fixed';
        pasteField.style.opacity = 0;
        document.body.appendChild(pasteField);
        pasteField.focus();

        // Attempt programmatic paste
        document.execCommand('paste');
        await new Promise(resolve => setTimeout(resolve, 50));

        handlePastedText(pasteField.value);
        document.body.removeChild(pasteField);

    } catch (error) {
        console.error('Paste failed:', error);
        UI.showError('Paste failed. Use keyboard shortcut (Ctrl+V)');
    }
}

function handlePastedText(text) {
    const input = document.getElementById('linkInput');
    if (!text) {
        UI.showStatusMessage('Clipboard is empty');
        return;
    }

    input.value = text;
    input.focus();
    UI.showStatusMessage('Pasted from clipboard');

    // Simple URL validation
    try {
        new URL(text);
    } catch {
        UI.showStatusMessage('Pasted text is not a valid URL', true);
    }
}

// Update the initialization code
document.addEventListener('DOMContentLoaded', async () => {
    Theme.init();
    document.getElementById('linkForm').onsubmit = handleSubmit;
    document.getElementById('clearAllBtn').onclick = handleClearAll;
    document.getElementById('forceClearBtn').onclick = handleForceClear;
    document.getElementById('pasteButton').onclick = handlePaste;

    // Add touch event listener for mobile
    document.getElementById('pasteButton').addEventListener('touchend', (e) => {
        e.preventDefault(); // Prevent mouse event emulation
        handlePaste();
    });

    // Load existing links on page load
    try {
        UI.showStatusMessage('Loading saved events...');
        const entries = await API.get();
        UI.updateList(entries);
        if (entries.length > 0) {
            UI.showStatusMessage(`Loaded ${entries.length} event${entries.length === 1 ? '' : 's'}`);
        }
    } catch (error) {
        console.error('Failed to load saved events:', error);
        UI.showError('Failed to load saved events');
    }

    // Add hidden textarea fallback
    const fallbackPaste = document.createElement('textarea');
    fallbackPaste.style.position = 'fixed';
    fallbackPaste.style.opacity = 0;
    document.body.appendChild(fallbackPaste);

    fallbackPaste.addEventListener('paste', (e) => {
        const text = e.clipboardData.getData('text/plain');
        document.getElementById('linkInput').value = text;
        fallbackPaste.blur();
    });

    // Add input validation
    const linkInput = document.getElementById('linkInput');
    linkInput.addEventListener('input', handleInputValidation);
    handleInputValidation(); // Initial check
});

// Add favicon handling to the link rendering (around line 200-250 range)
function renderLink(link) {
    const li = document.createElement('li');
    const faviconUrl = UrlUtils.getFavicon(link.url);

    li.innerHTML = `
        <div class="link-header">
            <div class="favicon-container">
                <img src="${faviconUrl}"
                     alt="Website icon"
                     class="favicon"
                     onerror="this.remove()">
            </div>

            <a href="${link.url}"
               target="_blank"
               rel="noopener"
               class="link-title">
                ${link.title || link.url}
            </a>

            <button class="remove-btn"
                    data-url="${link.url}"
                    aria-label="Remove link">
                ×
            </button>
        </div>

        ${link.description ? `<p class="link-description">${link.description}</p>` : ''}

        ${link.date !== 'Date TBD' ? `
            <div class="metadata">
                <span class="date-icon">📅</span>
                ${link.date}
            </div>
        ` : ''}
    `;

    return li;
}

// Add this at the top of the file
const UrlUtils = {
    getDomain(url) {
        try {
            const parsedUrl = new URL(url.startsWith('http') ? url : `https://${url}`);
            return parsedUrl.hostname;
        } catch {
            try {
                return new URL(`https://${url}`).hostname;
            } catch {
                return 'unknown-domain';
            }
        }
    },

    getFavicon(url, size = 32) {
        const domain = this.getDomain(url);
        return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}`;
    }
};