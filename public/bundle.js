// node_modules/normalize-url/index.js
var DATA_URL_DEFAULT_MIME_TYPE = "text/plain";
var DATA_URL_DEFAULT_CHARSET = "us-ascii";
var testParameter = (name, filters) => filters.some((filter) => filter instanceof RegExp ? filter.test(name) : filter === name);
var supportedProtocols = new Set([
  "https:",
  "http:",
  "file:"
]);
var hasCustomProtocol = (urlString) => {
  try {
    const { protocol } = new URL(urlString);
    return protocol.endsWith(":") && !protocol.includes(".") && !supportedProtocols.has(protocol);
  } catch {
    return false;
  }
};
var normalizeDataURL = (urlString, { stripHash }) => {
  const match = /^data:(?<type>[^,]*?),(?<data>[^#]*?)(?:#(?<hash>.*))?$/.exec(urlString);
  if (!match) {
    throw new Error(`Invalid URL: ${urlString}`);
  }
  let { type, data, hash } = match.groups;
  const mediaType = type.split(";");
  hash = stripHash ? "" : hash;
  let isBase64 = false;
  if (mediaType[mediaType.length - 1] === "base64") {
    mediaType.pop();
    isBase64 = true;
  }
  const mimeType = mediaType.shift()?.toLowerCase() ?? "";
  const attributes = mediaType.map((attribute) => {
    let [key, value = ""] = attribute.split("=").map((string) => string.trim());
    if (key === "charset") {
      value = value.toLowerCase();
      if (value === DATA_URL_DEFAULT_CHARSET) {
        return "";
      }
    }
    return `${key}${value ? `=${value}` : ""}`;
  }).filter(Boolean);
  const normalizedMediaType = [
    ...attributes
  ];
  if (isBase64) {
    normalizedMediaType.push("base64");
  }
  if (normalizedMediaType.length > 0 || mimeType && mimeType !== DATA_URL_DEFAULT_MIME_TYPE) {
    normalizedMediaType.unshift(mimeType);
  }
  return `data:${normalizedMediaType.join(";")},${isBase64 ? data.trim() : data}${hash ? `#${hash}` : ""}`;
};
function normalizeUrl(urlString, options) {
  options = {
    defaultProtocol: "http",
    normalizeProtocol: true,
    forceHttp: false,
    forceHttps: false,
    stripAuthentication: true,
    stripHash: false,
    stripTextFragment: true,
    stripWWW: true,
    removeQueryParameters: [/^utm_\w+/i],
    removeTrailingSlash: true,
    removeSingleSlash: true,
    removeDirectoryIndex: false,
    removeExplicitPort: false,
    sortQueryParameters: true,
    ...options
  };
  if (typeof options.defaultProtocol === "string" && !options.defaultProtocol.endsWith(":")) {
    options.defaultProtocol = `${options.defaultProtocol}:`;
  }
  urlString = urlString.trim();
  if (/^data:/i.test(urlString)) {
    return normalizeDataURL(urlString, options);
  }
  if (hasCustomProtocol(urlString)) {
    return urlString;
  }
  const hasRelativeProtocol = urlString.startsWith("//");
  const isRelativeUrl = !hasRelativeProtocol && /^\.*\//.test(urlString);
  if (!isRelativeUrl) {
    urlString = urlString.replace(/^(?!(?:\w+:)?\/\/)|^\/\//, options.defaultProtocol);
  }
  const urlObject = new URL(urlString);
  if (options.forceHttp && options.forceHttps) {
    throw new Error("The `forceHttp` and `forceHttps` options cannot be used together");
  }
  if (options.forceHttp && urlObject.protocol === "https:") {
    urlObject.protocol = "http:";
  }
  if (options.forceHttps && urlObject.protocol === "http:") {
    urlObject.protocol = "https:";
  }
  if (options.stripAuthentication) {
    urlObject.username = "";
    urlObject.password = "";
  }
  if (options.stripHash) {
    urlObject.hash = "";
  } else if (options.stripTextFragment) {
    urlObject.hash = urlObject.hash.replace(/#?:~:text.*?$/i, "");
  }
  if (urlObject.pathname) {
    const protocolRegex = /\b[a-z][a-z\d+\-.]{1,50}:\/\//g;
    let lastIndex = 0;
    let result = "";
    for (;; ) {
      const match = protocolRegex.exec(urlObject.pathname);
      if (!match) {
        break;
      }
      const protocol = match[0];
      const protocolAtIndex = match.index;
      const intermediate = urlObject.pathname.slice(lastIndex, protocolAtIndex);
      result += intermediate.replace(/\/{2,}/g, "/");
      result += protocol;
      lastIndex = protocolAtIndex + protocol.length;
    }
    const remnant = urlObject.pathname.slice(lastIndex, urlObject.pathname.length);
    result += remnant.replace(/\/{2,}/g, "/");
    urlObject.pathname = result;
  }
  if (urlObject.pathname) {
    try {
      urlObject.pathname = decodeURI(urlObject.pathname);
    } catch {
    }
  }
  if (options.removeDirectoryIndex === true) {
    options.removeDirectoryIndex = [/^index\.[a-z]+$/];
  }
  if (Array.isArray(options.removeDirectoryIndex) && options.removeDirectoryIndex.length > 0) {
    let pathComponents = urlObject.pathname.split("/");
    const lastComponent = pathComponents[pathComponents.length - 1];
    if (testParameter(lastComponent, options.removeDirectoryIndex)) {
      pathComponents = pathComponents.slice(0, -1);
      urlObject.pathname = pathComponents.slice(1).join("/") + "/";
    }
  }
  if (urlObject.hostname) {
    urlObject.hostname = urlObject.hostname.replace(/\.$/, "");
    if (options.stripWWW && /^www\.(?!www\.)[a-z\-\d]{1,63}\.[a-z.\-\d]{2,63}$/.test(urlObject.hostname)) {
      urlObject.hostname = urlObject.hostname.replace(/^www\./, "");
    }
  }
  if (Array.isArray(options.removeQueryParameters)) {
    for (const key of [...urlObject.searchParams.keys()]) {
      if (testParameter(key, options.removeQueryParameters)) {
        urlObject.searchParams.delete(key);
      }
    }
  }
  if (!Array.isArray(options.keepQueryParameters) && options.removeQueryParameters === true) {
    urlObject.search = "";
  }
  if (Array.isArray(options.keepQueryParameters) && options.keepQueryParameters.length > 0) {
    for (const key of [...urlObject.searchParams.keys()]) {
      if (!testParameter(key, options.keepQueryParameters)) {
        urlObject.searchParams.delete(key);
      }
    }
  }
  if (options.sortQueryParameters) {
    urlObject.searchParams.sort();
    try {
      urlObject.search = decodeURIComponent(urlObject.search);
    } catch {
    }
  }
  if (options.removeTrailingSlash) {
    urlObject.pathname = urlObject.pathname.replace(/\/$/, "");
  }
  if (options.removeExplicitPort && urlObject.port) {
    urlObject.port = "";
  }
  const oldUrlString = urlString;
  urlString = urlObject.toString();
  if (!options.removeSingleSlash && urlObject.pathname === "/" && !oldUrlString.endsWith("/") && urlObject.hash === "") {
    urlString = urlString.replace(/\/$/, "");
  }
  if ((options.removeTrailingSlash || urlObject.pathname === "/") && urlObject.hash === "" && options.removeSingleSlash) {
    urlString = urlString.replace(/\/$/, "");
  }
  if (hasRelativeProtocol && !options.normalizeProtocol) {
    urlString = urlString.replace(/^http:\/\//, "//");
  }
  if (options.stripProtocol) {
    urlString = urlString.replace(/^(?:https?:)?\/\//, "");
  }
  return urlString;
}

// public/helpers.js
var URL_NORMALIZATION_OPTIONS = {
  stripHash: true,
  stripWWW: true,
  removeQueryParameters: [
    /^utm_/i,
    "fbclid",
    "gclid",
    "dclid",
    "gbraid",
    "mc_cid",
    "mc_eid",
    "_ga",
    "ref",
    "source",
    "campaign",
    "medium"
  ],
  forceHttps: true,
  stripProtocol: false,
  removeTrailingSlash: true,
  removeSingleSlash: true,
  sortQueryParameters: true
};
var safeUrlOperation = (operation) => {
  try {
    return operation();
  } catch {
    return null;
  }
};
var normalizeInstagramUrl = (url) => {
  const urlObj = safeUrlOperation(() => new URL(url));
  if (!urlObj || !urlObj.hostname.includes("instagram.com"))
    return url;
  const match = urlObj.pathname.match(/\/p\/([^\/]+)/);
  return match ? `https://instagram.com/p/${match[1]}` : url;
};
var normalizeEventUrl = (url) => {
  const instagramUrl = normalizeInstagramUrl(url);
  return normalizeUrl(instagramUrl, URL_NORMALIZATION_OPTIONS);
};
var isValidUrl = (url) => {
  return safeUrlOperation(() => {
    new URL(url);
    return true;
  }) ?? false;
};
var getDomain = (url) => {
  return safeUrlOperation(() => new URL(normalizeEventUrl(url)).hostname) ?? "";
};
var getFavicon = (url, size = 32) => {
  const domain = getDomain(url);
  return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}` : "";
};
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var withRetries = async (fn, retries = 3, delay = 1000) => {
  let lastError;
  for (let attempt = 0;attempt < retries; attempt++) {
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

// public/api.js
var defaultOptions = {
  headers: {
    "Content-Type": "application/json"
  }
};
var handleApiResponse = async (response) => {
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.details || data.error || "Request failed");
  }
  return data;
};
var API = {
  async request(endpoint, options = {}) {
    const mergedOptions = { ...defaultOptions, ...options };
    const makeRequest = async () => {
      const res = await fetch(`/api/${endpoint}`, mergedOptions);
      if (res.status === 429) {
        const retryAfter = parseInt(res.headers.get("Retry-After") || "1", 10);
        await sleep(retryAfter * 1000);
        throw new Error("Rate limited");
      }
      return handleApiResponse(res);
    };
    return withRetries(makeRequest);
  },
  get: () => withRetries(async () => {
    const response = await API.request("links");
    if (!response.success || !Array.isArray(response.entries)) {
      throw new Error("Invalid response format from server");
    }
    return response.entries;
  }),
  post: (url) => API.request("links", {
    method: "POST",
    body: JSON.stringify({ url })
  }),
  delete: (url) => API.request("links", {
    method: "DELETE",
    body: JSON.stringify({ url })
  }),
  analyze: (url) => API.request("analyze", {
    method: "POST",
    body: JSON.stringify({ url })
  }),
  clearAll: () => API.request("links/clear", {
    method: "POST"
  }),
  forceClear: () => API.request("links/force-clear", {
    method: "POST"
  }),
  update: (url, updates) => API.request("links", {
    method: "PATCH",
    body: JSON.stringify({ url, updates })
  })
};

// public/ui.js
function createLocalDate(dateStr) {
  if (dateStr && dateStr.includes(",")) {
    const parsed = new Date(dateStr);
    if (!isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  if (dateStr && dateStr.includes("-") && dateStr.split("-").length === 3) {
    const [year, month, day] = dateStr.split("-").map(Number);
    if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
      return new Date(year, month - 1, day);
    }
  }
  return new Date(9999, 11, 31);
}
var UI = {
  _statusTimeout: null,
  _activeEditor: null,
  renderEventCard(entry) {
    const url = typeof entry.url === "string" ? entry.url : entry.url?.url;
    if (!url)
      return "";
    const faviconUrl = getFavicon(url);
    const details = entry.details || {};
    const isLoading = !entry.details;
    const li = document.createElement("li");
    li.className = `bg-neutral-100/20 dark:bg-neutral-800/20 border border-neutral-200/30 dark:border-neutral-700/30 rounded-md overflow-hidden transition-colors ${isLoading ? "animate-pulse" : ""}`;
    li.dataset.url = encodeURIComponent(url);
    li.innerHTML = `
			<div class="flex justify-between items-center p-4 cursor-pointer">
				<div class="flex items-center gap-4 min-w-0">
					<img src="${faviconUrl}" alt="" class="w-6 h-6 rounded-sm object-contain shrink-0">
					<div class="min-w-0">
						<h3 class="text-sm truncate">
							${isLoading ? '<div class="h-5 bg-neutral-200 dark:bg-neutral-700 rounded-sm w-48"></div>' : `<span class="editable" data-field="title">${details.title || new URL(url).hostname}</span>`}
						</h3>
						<div class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
							${isLoading ? '<div class="h-4 bg-neutral-200 dark:bg-neutral-700 rounded-sm w-32"></div>' : `${details.date !== "Date TBD" ? `<span>${details.date}</span> • ` : ""}
									${details.time !== "No specific time" ? `<span>${details.time}</span> • ` : ""}
									<span>${details.location?.split(",")[0] || "Location TBD"}</span>`}
						</div>
					</div>
				</div>
				<div class="flex items-center gap-2 ml-4">
					${details.image ? `
					<button
						class="preview-btn p-1.5 text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 rounded-sm transition-colors cursor-pointer"
						style="cursor:pointer;"
						aria-label="Preview image"
					>
						\uD83D\uDCF7
					</button>` : ""}
					<button
						class="delete-btn p-1.5 text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 rounded-sm transition-colors cursor-pointer"
						style="cursor:pointer;"
						aria-label="Delete event"
					>
						×
					</button>
				</div>
			</div>
			<div class="expandedDetails hidden transform -translate-y-2 opacity-0 transition-all duration-200 ease-out border-t border-neutral-200 dark:border-neutral-700 bg-neutral-100/50 dark:bg-neutral-800/50">
				${!isLoading ? `
					<div class="p-4 space-y-3">
						${details.date ? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Date</span>
								<span class="editable" data-field="date">${details.date}</span>
							</div>
						` : ""}
						${details.time ? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Time</span>
								<span class="editable" data-field="time">${details.time}</span>
							</div>
						` : ""}
						${details.location ? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Location</span>
								<span class="editable" data-field="location">${details.location}</span>
							</div>
						` : ""}
						${details.price ? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Price</span>
								<span class="editable" data-field="price">${details.price}</span>
							</div>
						` : ""}
						${details.organizer ? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Organizer</span>
								<span class="editable" data-field="organizer">${details.organizer}</span>
							</div>
						` : ""}
						${details.description ? `
							<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
								<span class="text-gray-500 dark:text-gray-400">Details</span>
								<span class="editable" data-field="description">${details.description}</span>
							</div>
						` : ""}
						<div class="grid grid-cols-[80px_1fr] gap-4 text-sm">
							<span class="text-gray-500 dark:text-gray-400">Site</span>
							<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline break-all">${url}</a>
						</div>
						<div class="flex justify-end mt-4">
							<button class="edit-mode-btn text-sm px-3 py-1.5 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-sm transition-colors">
								Edit
							</button>
						</div>
					</div>
				` : `
					<div class="p-4 space-y-4">
						<div class="h-4 bg-gray-200 dark:bg-gray-700 rounded-sm w-3/4 animate-pulse"></div>
						<div class="h-4 bg-gray-200 dark:bg-gray-700 rounded-sm w-1/2 animate-pulse"></div>
					</div>
				`}
			</div>
		`;
    const linkContent = li.querySelector("div:first-child");
    if (linkContent) {
      linkContent.addEventListener("click", (e) => {
        if (!e.target.closest(".delete-btn") && !e.target.closest(".preview-btn")) {
          const detailsEl = li.querySelector(".expandedDetails");
          detailsEl.classList.toggle("hidden");
          detailsEl.classList.toggle("opacity-0");
          detailsEl.classList.toggle("-translate-y-2");
          detailsEl.classList.toggle("border-transparent");
        }
      });
    }
    const deleteBtn = li.querySelector(".delete-btn");
    if (deleteBtn) {
      deleteBtn.addEventListener("click", () => handleDelete(url));
    }
    const previewBtn = li.querySelector(".preview-btn");
    if (previewBtn && details.image) {
      previewBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showImagePreview(details.image, details.title);
      });
    }
    const editBtn = li.querySelector(".edit-mode-btn");
    if (editBtn) {
      editBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const isEditing = li.classList.toggle("editing");
        if (isEditing) {
          editBtn.textContent = "Save";
          const edits = {};
          li.querySelectorAll(".editable").forEach((field) => {
            const original = field.textContent;
            const textarea = document.createElement("textarea");
            const styles = window.getComputedStyle(field);
            textarea.value = original;
            textarea.className = "edit-input bg-transparent w-full resize-none border-0 p-0 focus:ring-0";
            textarea.dataset.field = field.dataset.field;
            textarea.style.cssText = `
							height: ${styles.height};
							min-height: ${styles.height};
							line-height: ${styles.lineHeight};
							font-size: ${styles.fontSize};
							font-family: ${styles.fontFamily};
							overflow-y: hidden;
						`;
            field.replaceWith(textarea);
            edits[field.dataset.field] = original;
          });
          const cancelBtn = document.createElement("button");
          cancelBtn.className = "text-sm px-3 py-1.5 bg-neutral-100/30 dark:bg-neutral-800/30 rounded-sm ml-2";
          cancelBtn.textContent = "Cancel";
          cancelBtn.addEventListener("click", (e2) => {
            e2.stopPropagation();
            li.classList.remove("editing");
            editBtn.textContent = "Edit";
            cancelBtn.remove();
            li.querySelectorAll(".edit-input").forEach((input) => {
              const field = document.createElement("span");
              field.className = "editable";
              field.dataset.field = input.dataset.field;
              field.textContent = edits[input.dataset.field];
              input.replaceWith(field);
            });
          });
          editBtn.after(cancelBtn);
        } else {
          const updates = {};
          li.querySelectorAll(".edit-input").forEach((input) => {
            updates[input.dataset.field] = input.value.trim();
          });
          try {
            editBtn.disabled = true;
            const response = await API.update(url, updates);
            UI.showStatusMessage("Changes saved successfully");
            if (response.entries)
              UI.updateList(response.entries);
          } catch (error) {
            UI.showStatusMessage("Failed to save changes", true);
          } finally {
            editBtn.disabled = false;
            editBtn.textContent = "Edit";
            li.querySelector(".edit-mode-btn + button")?.remove();
          }
        }
      });
    }
    return li;
  },
  updateList(entries) {
    const expandedUrls = new Set;
    document.querySelectorAll(".expandedDetails.visible").forEach((details) => {
      const listItem = details.closest(".linkItem");
      if (listItem) {
        expandedUrls.add(decodeURIComponent(listItem.dataset.url));
      }
    });
    const datedEntries = [];
    const undatedEntries = [];
    entries.forEach((entry) => {
      if (entry.details?.date && entry.details.date !== "Date TBD") {
        datedEntries.push(entry);
      } else {
        undatedEntries.unshift(entry);
      }
    });
    datedEntries.sort((a, b) => {
      if (!a.details.date || a.details.date === "Date TBD")
        return 1;
      if (!b.details.date || b.details.date === "Date TBD")
        return -1;
      const dateA = createLocalDate(a.details.date);
      const dateB = createLocalDate(b.details.date);
      if (isNaN(dateA.getTime()))
        return 1;
      if (isNaN(dateB.getTime()))
        return -1;
      return dateA - dateB;
    });
    const list = document.getElementById("linkList");
    list.innerHTML = "";
    const groupEntries = (entries2) => {
      const groups = [];
      let currentDate = null;
      let currentGroup = null;
      entries2.forEach((entry) => {
        if (!entry.details.date || entry.details.date === "Date TBD") {
          return;
        }
        const eventDate = createLocalDate(entry.details.date);
        if (isNaN(eventDate.getTime())) {
          return;
        }
        const dateStr = eventDate.toDateString();
        if (dateStr !== currentDate) {
          currentGroup = {
            date: eventDate,
            entries: [],
            dateStr
          };
          groups.push(currentGroup);
          currentDate = dateStr;
        }
        currentGroup.entries.push(entry);
      });
      return groups;
    };
    const createSection = (title, entries2, dateObj = null) => {
      const section = document.createElement("li");
      section.className = "day-section";
      const dateLabel = dateObj ? dateObj.toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: dateObj.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined
      }) : title;
      section.innerHTML = `
				<div class="flex items-center my-6">
					<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
					<span class="mx-4 text-xs text-neutral-500 dark:text-neutral-400">${dateLabel}</span>
					<div class="grow border-t border-neutral-200/50 dark:border-neutral-700/50"></div>
				</div>
				<ul class="events-container space-y-3"></ul>
			`;
      const container = section.querySelector(".events-container");
      entries2.forEach((entry) => {
        const card = this.renderEventCard(entry);
        container.appendChild(card);
        if (expandedUrls.has(entry.url)) {
          card.querySelector(".expandedDetails")?.classList.add("visible");
        }
      });
      section.querySelector(".flex.items-center.my-6")?.addEventListener("click", this.toggleDate.bind(this));
      return section;
    };
    if (undatedEntries.length > 0) {
      list.appendChild(createSection("Fetching details", undatedEntries));
    }
    const datedGroups = groupEntries(datedEntries);
    datedGroups.forEach((group) => {
      list.appendChild(createSection("", group.entries, group.date));
    });
    const clearAllBtn = document.getElementById("clearAllBtn");
    if (clearAllBtn) {
      clearAllBtn.style.display = entries.length ? "block" : "none";
    }
  },
  handleItemClick(event, url) {
    const listItem = document.querySelector(`[data-url="${url}"]`);
    if (!listItem)
      return;
    const detailsElement = listItem.querySelector(".expandedDetails");
    if (!detailsElement)
      return;
    if (event.target.closest(".buttonGroup"))
      return;
    const wasVisible = detailsElement.classList.contains("visible");
    document.querySelectorAll(".expandedDetails.visible").forEach((el) => {
      if (el !== detailsElement)
        el.classList.remove("visible");
    });
    detailsElement.classList.toggle("visible", !wasVisible);
  },
  showStatusMessage(message, isError = false) {
    const statusBar = document.getElementById("statusBar");
    if (!statusBar)
      return;
    clearTimeout(this._statusTimeout);
    statusBar.textContent = message;
    statusBar.classList.toggle("error", isError);
    statusBar.classList.add("visible");
    this._statusTimeout = setTimeout(() => {
      statusBar.classList.remove("visible");
    }, 3000);
  },
  showError(message) {
    this.showStatusMessage(message, true);
  },
  toggleLoading(element, isLoading) {
    element.classList.toggle("loading", isLoading);
  },
  clearInput() {
    document.getElementById("linkInput").value = "";
  },
  async refreshList() {
    try {
      const entries = await API.get();
      this.updateList(entries);
    } catch (error) {
      console.error("Failed to refresh list:", error);
      this.showError("Failed to refresh event list");
    }
  },
  toggleDate(event) {
    const divider = event.target.closest(".day-divider");
    if (!divider)
      return;
    const container = divider.parentElement.querySelector(".events-container");
    const isCollapsed = container.classList.toggle("collapsed");
    const eventCount = divider.querySelector(".event-count");
    eventCount.style.display = isCollapsed ? "inline" : "none";
  },
  clearActiveEditor() {
    if (this._activeEditor) {
      const { element, originalText } = this._activeEditor;
      element.innerHTML = originalText;
      element.classList.remove("editing");
      this._activeEditor = null;
    }
  }
};

// public/app.js
function initTheme() {
  const themeToggle = document.getElementById("themeToggle");
  if (!themeToggle)
    return;
  const updateTheme = (isDark) => {
    document.documentElement.classList.toggle("dark", isDark);
    themeToggle.textContent = isDark ? "☀️" : "\uD83C\uDF19";
    localStorage.theme = isDark ? "dark" : "light";
  };
  themeToggle.addEventListener("click", () => {
    const isDark = !document.documentElement.classList.contains("dark");
    updateTheme(isDark);
  });
  updateTheme(document.documentElement.classList.contains("dark"));
}
var Parsers = {
  getParser(url) {
    try {
      const { hostname } = new URL(url);
      return hostname.includes("instagram.com") ? "instagram" : "default";
    } catch {
      return "default";
    }
  },
  applyParser(parserType, data) {
    switch (parserType) {
      case "instagram":
        return this.instagramParser(data);
      default:
        return this.defaultParser(data);
    }
  },
  instagramParser: (jsonData) => {
    const caption = jsonData.caption?.text || "";
    return {
      title: caption.split(`
`)[0] || "Instagram Event",
      date: jsonData.taken_at ? new Date(jsonData.taken_at * 1000).toISOString().split("T")[0] : "Date TBD",
      location: (caption.match(/📍([^\n]+)/) || [])[1] || "Location TBD"
    };
  },
  defaultParser: (document2) => {
  }
};
function handleInputValidation() {
  const input = document.getElementById("linkInput");
  const submitBtn = document.querySelector('form button[type="submit"]');
  if (!input || !submitBtn)
    return;
  submitBtn.disabled = !isValidUrl(input.value.trim());
}
async function handleSubmit(e) {
  e.preventDefault();
  const submitBtn = document.querySelector('form button[type="submit"]');
  if (submitBtn.disabled)
    return;
  let url = document.getElementById("linkInput").value.trim();
  url = normalizeEventUrl(url);
  if (!url)
    return;
  try {
    const entries = await API.post(url);
    UI.updateList(entries);
    UI.clearInput();
    UI.showStatusMessage("Analyzing event details...");
    try {
      const parserType = Parsers.getParser(url);
      const parser = Parsers.applyParser(parserType, url);
      const updatedEntries = await API.analyze(url);
      UI.updateList(updatedEntries);
      UI.showStatusMessage("Analysis complete");
    } catch (error) {
      UI.showError(error.message);
      await UI.refreshList();
    }
  } catch (error) {
    UI.showError(error.message);
  }
}
async function handleDelete(url) {
  try {
    UI.showStatusMessage("Deleting event...");
    const response = await API.delete(url);
    if (response.entries) {
      UI.updateList(response.entries);
      UI.showStatusMessage("Event deleted");
    } else {
      console.error("No entries returned after deletion");
      await UI.refreshList();
    }
  } catch (error) {
    UI.showError(error.message);
    await UI.refreshList();
  }
}
async function handleClearAll() {
  const btn = document.getElementById("clearAllBtn");
  if (!confirm("Are you sure you want to clear all events?"))
    return;
  try {
    UI.toggleLoading(btn, true);
    UI.showStatusMessage("Clearing all links...");
    const entries = await API.clearAll();
    UI.updateList(entries || []);
    UI.showStatusMessage("All links cleared");
  } catch (error) {
    UI.showError(error.message || "Failed to clear all links");
  } finally {
    UI.toggleLoading(btn, false);
  }
}
async function handlePaste() {
  const input = document.getElementById("linkInput");
  try {
    if (navigator.clipboard?.readText) {
      const text = await navigator.clipboard.readText();
      handlePastedText(text);
      return;
    }
    const pasteField = document.createElement("textarea");
    pasteField.style.position = "fixed";
    pasteField.style.opacity = 0;
    document.body.appendChild(pasteField);
    pasteField.focus();
    document.execCommand("paste");
    await new Promise((resolve) => setTimeout(resolve, 50));
    handlePastedText(pasteField.value);
    document.body.removeChild(pasteField);
  } catch (error) {
    console.error("Paste failed:", error);
    UI.showError("Paste failed. Use keyboard shortcut (Ctrl+V)");
  }
}
function handlePastedText(text) {
  const input = document.getElementById("linkInput");
  if (!text) {
    UI.showStatusMessage("Clipboard is empty");
    return;
  }
  input.value = text;
  input.focus();
  UI.showStatusMessage("Pasted from clipboard");
  try {
    new URL(text);
  } catch {
    UI.showStatusMessage("Pasted text is not a valid URL", true);
  }
}
function setupDialog(dialogId, triggerButtonId) {
  const dialog = document.getElementById(dialogId);
  const trigger = document.getElementById(triggerButtonId);
  if (!dialog || !trigger)
    return;
  trigger.addEventListener("click", () => {
    const isDarkMode = document.documentElement.classList.contains("dark");
    dialog.classList.toggle("dark", isDarkMode);
    dialog.showModal();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog)
      dialog.close();
  });
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    dialog.close();
  });
}
function showImagePreview(imageUrl, title) {
  const dialog = document.querySelector(".image-dialog");
  const img = dialog?.querySelector("img");
  if (!dialog || !img)
    return;
  dialog.classList.add("loading");
  dialog.showModal();
  img.style.opacity = "0";
  img.onload = () => {
    dialog.classList.remove("loading");
    img.style.opacity = "1";
  };
  img.onerror = () => {
    dialog.classList.remove("loading");
    img.alt = "Failed to load image";
    img.style.opacity = "1";
  };
  img.alt = title || "Event preview";
  img.src = `/api/proxy?url=${encodeURIComponent(imageUrl)}`;
}
function closeImageDialog() {
  const dialog = document.querySelector(".image-dialog");
  const img = dialog?.querySelector("img");
  if (!dialog)
    return;
  dialog.close();
  if (img) {
    setTimeout(() => {
      img.src = "";
      img.style.opacity = "0";
    }, 50);
  }
}
document.addEventListener("DOMContentLoaded", async () => {
  initTheme();
  const isDark = document.documentElement.classList.contains("dark");
  const dialogs = document.querySelectorAll("dialog");
  dialogs.forEach((dialog) => {
    dialog.classList.toggle("dark", isDark);
  });
  try {
    UI.showStatusMessage("Loading saved events...");
    const entries = await API.get();
    UI.updateList(entries);
    if (entries.length > 0) {
      UI.showStatusMessage(`Loaded ${entries.length} event${entries.length === 1 ? "" : "s"}`);
    }
  } catch (error) {
    console.error("Failed to load saved events:", error);
    UI.showError("Failed to load saved events");
  }
  const fallbackPaste = document.createElement("textarea");
  fallbackPaste.style.position = "fixed";
  fallbackPaste.style.opacity = 0;
  document.body.appendChild(fallbackPaste);
  fallbackPaste.addEventListener("paste", (e) => {
    const text = e.clipboardData.getData("text/plain");
    document.getElementById("linkInput").value = text;
    fallbackPaste.blur();
  });
  const linkInput = document.getElementById("linkInput");
  linkInput.addEventListener("input", handleInputValidation);
  handleInputValidation();
  setupDialog("infoDialog", "infoButton");
  const imageDialog = document.querySelector(".image-dialog");
  if (imageDialog) {
    imageDialog.addEventListener("click", (e) => {
      if (!e.target.closest("img")) {
        closeImageDialog();
      }
    });
    imageDialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      closeImageDialog();
    });
  }
  const linkForm = document.getElementById("linkForm");
  if (linkForm) {
    linkForm.addEventListener("submit", (e) => {
      e.preventDefault();
      handleSubmit(e);
    });
  }
  const clearAllBtn = document.getElementById("clearAllBtn");
  if (clearAllBtn) {
    clearAllBtn.addEventListener("click", (e) => {
      e.preventDefault();
      handleClearAll();
    });
  }
  const pasteButton = document.getElementById("pasteButton");
  if (pasteButton) {
    pasteButton.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlePaste();
    });
    pasteButton.addEventListener("touchend", (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlePaste();
    });
  }
});
document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  const form = document.getElementById("linkForm");
  if (form) {
    form.addEventListener("submit", handleSubmit);
  }
  const input = document.getElementById("linkInput");
  if (input) {
    input.addEventListener("input", handleInputValidation);
  }
  const pasteBtn = document.getElementById("pasteButton");
  if (pasteBtn) {
    pasteBtn.addEventListener("click", handlePaste);
  }
  const infoBtn = document.getElementById("infoButton");
  if (infoBtn) {
    setupDialog("infoDialog", "infoButton");
  }
  const clearAllBtn = document.getElementById("clearAllBtn");
  if (clearAllBtn) {
    clearAllBtn.addEventListener("click", handleClearAll);
  }
});
initTheme();
export {
  showImagePreview,
  handleDelete,
  closeImageDialog
};
