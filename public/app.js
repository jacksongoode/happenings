const UI = {
  renderEventCard(entry) {
    // Get the URL from the entry
    const url =
      typeof entry.url === 'string' ? entry.url : entry.url?.url;
    if (!url) return '';

    // Extract event details; use defaults if missing.
    const details = entry.details || {};
    const title = details.title || 'Untitled Event';
    const date = details.date || 'Date TBD';
    const time = details.time || 'No specific time';
    const location = details.location || 'Location Unknown';
    const mapLink = details.mapLink;
    const description = details.description || '';
    const price = details.price || '';
    const organizer = details.organizer || '';

    // If a map link exists, embed it into the location text.
    const locationDisplay = mapLink
      ? `<a href="${mapLink}" target="_blank" rel="noopener noreferrer">${location}</a>`
      : location;

    return `
      <div class="event-card">
        <h2>${title}</h2>
        <p>Date: ${date}</p>
        <p>Time: ${time}</p>
        <p>Location: ${locationDisplay}</p>
        <p>Description: ${description}</p>
        <p>Price: ${price}</p>
        <p>Organizer: ${organizer}</p>
      </div>
    `;
  },

  // (Other UI functions remain unchanged)
};