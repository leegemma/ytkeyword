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
CREATE TABLE IF NOT EXISTS scheduler (
  id INTEGER PRIMARY KEY CHECK (id=1),
  checked INTEGER NOT NULL,
  succeeded INTEGER NOT NULL
);

-- Reserve one search before each regional request, including failed attempts.
CREATE TABLE IF NOT EXISTS country_cache (
  day TEXT NOT NULL,
  region TEXT NOT NULL,
  query TEXT NOT NULL,
  measured INTEGER NOT NULL,
  items TEXT,
  error TEXT,
  units INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day, region, query)
);
CREATE TABLE IF NOT EXISTS country_plan (
  id INTEGER PRIMARY KEY CHECK (id=1),
  plan TEXT,
  last_day TEXT,
  recent TEXT
);
