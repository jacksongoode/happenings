-- Happenings Schema (Normalized)

-- Users table
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_text TEXT NOT NULL,
    calendar_token TEXT UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Sessions table for secure auth
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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

    -- Legacy field for migration compatibility (can be removed later)
    sort_date_time TEXT,

    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_happenings_user_date ON happenings(user_id, start_date);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
