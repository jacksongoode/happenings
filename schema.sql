-- Happenings Schema (Normalized)

-- Users table
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL, -- PBKDF2 Hash
    calendar_token TEXT UNIQUE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Sessions table for secure auth
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
);

-- Happenings (events) table
-- Normalized with core fields for high-reliability sorting and display
CREATE TABLE IF NOT EXISTS happenings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    url TEXT NOT NULL,

    -- Core display fields (Pulled out of JSON)
    title TEXT,
    start_date TEXT, -- YYYY-MM-DD for easy SQL sorting
    location_title TEXT,

    -- All other metadata remains in JSON for flexibility
    details_json TEXT,

    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
);

-- Pages a user follows (see src/services/sources); a cron adds their new events
CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    url TEXT NOT NULL,
    label TEXT, -- display name from the source, e.g. @handle
    timezone TEXT,
    cursor TEXT, -- ms timestamp of the newest item seen
    events_json TEXT NOT NULL DEFAULT '[]', -- upcoming events found, for restoring deleted ones
    last_run_at DATETIME,
    last_error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, url),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
);

-- Browsers sent the morning summary of the day's events (src/services/push.ts)
CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    keys_json TEXT NOT NULL, -- { p256dh, auth }
    timezone TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
);

-- User actions and outside calls (src/services/metrics.ts); pruned after 90 days
CREATE TABLE IF NOT EXISTS events (
    at INTEGER NOT NULL, -- ms timestamp
    action TEXT NOT NULL, -- e.g. "POST /api/subscribe", "relay", "ai"
    user_id TEXT,
    ok INTEGER NOT NULL,
    ms INTEGER,
    detail TEXT -- JSON: url, status, error
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_events_at ON events(at);
CREATE INDEX IF NOT EXISTS idx_happenings_user_date ON happenings(user_id, start_date);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Trigger to update updated_at
CREATE TRIGGER IF NOT EXISTS update_happenings_timestamp
AFTER UPDATE ON happenings
FOR EACH ROW
BEGIN
    UPDATE happenings SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.id;
END;
