// Database schema. Created automatically on first request, so café owners never run SQL.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    short TEXT NOT NULL UNIQUE,
    stamps INTEGER NOT NULL DEFAULT 0,
    total_stamps INTEGER NOT NULL DEFAULT 0,
    redeemed INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    note TEXT,
    created INTEGER NOT NULL,
    last_seen INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS tokens (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    n INTEGER NOT NULL,
    created INTEGER NOT NULL,
    expires INTEGER NOT NULL,
    used_at INTEGER,
    card_short TEXT,
    result TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    card_short TEXT,
    n INTEGER,
    stamps_after INTEGER
  )`,
  // One row: the café logo (PNG/JPEG/WebP, base64). Kept out of settings so it isn't read on every request.
  `CREATE TABLE IF NOT EXISTS logo (id INTEGER PRIMARY KEY CHECK (id = 1), type TEXT NOT NULL, data TEXT NOT NULL, v INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_fail (k TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS events_at ON events(at)`,
  `CREATE INDEX IF NOT EXISTS tokens_expires ON tokens(expires)`,
];
