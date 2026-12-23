-- 2026-12-20: each event keeps the theme its organizer picked. Old events stay Classic.
ALTER TABLE events ADD COLUMN theme TEXT NOT NULL DEFAULT 'classic';
