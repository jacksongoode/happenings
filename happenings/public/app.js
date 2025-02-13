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
            // Don't show the status message here, let the error handler deal with it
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

        const decodedUrl = decodeURIComponent(url);
        let favicon = '';

        try {
            const urlObj = new URL(decodedUrl);
            favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(urlObj.hostname)}&sz=32`;
        } catch (urlError) {
            console.warn('Invalid URL for favicon:', decodedUrl);
        }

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
                        ${favicon ? `<img src="${favicon}" alt="" class="favicon">` : ''}
                        <button onclick="handleDelete('${decodedUrl}')">×</button>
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
                        <a href="${decodedUrl}" target="_blank" rel="noopener noreferrer">${decodedUrl}</a>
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

async function handleSubmit(e) {
    e.preventDefault();
    const url = document.getElementById('linkInput').value.trim();
    if (!url) return;

    try {
        // First add the link and update UI immediately
        const entries = await API.post(url);
        UI.updateList(entries);
        UI.clearInput();
        UI.showStatusMessage('Analyzing event details...');

        // Then start analysis
        try {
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

// Update the initialization code
document.addEventListener('DOMContentLoaded', async () => {
    Theme.init();
    document.getElementById('linkForm').onsubmit = handleSubmit;
    document.getElementById('clearAllBtn').onclick = handleClearAll;
    document.getElementById('forceClearBtn').onclick = handleForceClear;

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
});