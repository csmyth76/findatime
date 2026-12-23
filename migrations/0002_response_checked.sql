-- 2026-12-20: mark times read from a pasted chat until the person checks them. Old rows count as checked.
ALTER TABLE responses ADD COLUMN checked INTEGER NOT NULL DEFAULT 1;
