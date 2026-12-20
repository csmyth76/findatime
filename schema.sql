CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dates TEXT NOT NULL,          -- JSON array of "YYYY-MM-DD"
  start_min INTEGER NOT NULL,   -- minutes after midnight
  end_min INTEGER NOT NULL,
  slot_min INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS responses (
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  avail TEXT NOT NULL,          -- one char per slot: 0 no, 1 if needed, 2 available
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, name)
);
