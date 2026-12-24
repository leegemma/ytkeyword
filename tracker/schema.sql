CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('video','channel')),
  added INTEGER NOT NULL,
  interval_min INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL,
  measured INTEGER,
  metadata TEXT NOT NULL DEFAULT '{}',
  samples TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS usage (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
);
