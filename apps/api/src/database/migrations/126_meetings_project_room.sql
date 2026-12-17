-- Project room: one standing meeting room per project that the project team can join at any time, instead of
-- creating a new meeting each time. Additive only: one new column with a default, one new partial unique index.
-- Existing meetings are untouched (is_standing = false for all of them).
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS is_standing BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_meetings_one_standing_per_project ON meetings(project_id) WHERE is_standing;
