CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dates TEXT NOT NULL,          -- JSON array of "YYYY-MM-DD"
  start_min INTEGER NOT NULL,   -- minutes after midnight
  end_min INTEGER NOT NULL,
  slot_min INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  theme TEXT NOT NULL DEFAULT 'classic' -- an id from shared/themes.ts
);

CREATE TABLE IF NOT EXISTS responses (
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  avail TEXT NOT NULL,          -- one char per slot: 0 no, 1 if needed, 2 available
  checked INTEGER NOT NULL DEFAULT 1, -- 0 while the times came from a pasted chat and the person hasn't checked them
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, name)
);

-- Daily paste counts. visitor is a salted hash of the IP address, or '*' for everyone together.
CREATE TABLE IF NOT EXISTS usage (
  day TEXT NOT NULL,            -- UTC "YYYY-MM-DD"
  visitor TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, visitor)
);
