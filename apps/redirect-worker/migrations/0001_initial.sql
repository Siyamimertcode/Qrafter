CREATE TABLE IF NOT EXISTS links (
  code TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  edit_hash TEXT NOT NULL,
  scans INTEGER NOT NULL DEFAULT 0 CHECK (scans >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creation_limits (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  created INTEGER NOT NULL CHECK (created BETWEEN 1 AND 10),
  PRIMARY KEY (ip_hash, day)
);
