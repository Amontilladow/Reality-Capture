BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Sticky notes: a personal task or reminder (user_tasks, migration 085) is
-- now also a coloured, pinnable note with an optional reminder.
--   color           the note's paper colour (null = yellow)
--   pinned          pinned notes sort first
--   remind_minutes  send a reminder this many minutes before the due time
--                   (null = no reminder)
--   reminded_for    the due date and time a reminder was last sent for, so
--                   one reminder goes out per due time and a rescheduled
--                   note is reminded again
-- Additive and nullable or defaulted: existing rows and queries are unchanged.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS color          VARCHAR(10);
ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS pinned         BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS remind_minutes SMALLINT;
ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS reminded_for   TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tasks_color_check') THEN
    ALTER TABLE user_tasks ADD CONSTRAINT user_tasks_color_check
      CHECK (color IS NULL OR color IN ('yellow', 'green', 'pink', 'blue', 'purple', 'orange'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tasks_remind_check') THEN
    ALTER TABLE user_tasks ADD CONSTRAINT user_tasks_remind_check
      CHECK (remind_minutes IS NULL OR remind_minutes BETWEEN 1 AND 1440);
  END IF;
END $$;

-- The reminder scan only looks at open notes that ask for a reminder.
CREATE INDEX IF NOT EXISTS idx_user_tasks_remind
  ON user_tasks (due_date) WHERE remind_minutes IS NOT NULL AND status <> 'done';

INSERT INTO _migrations (filename) VALUES ('112_sticky_notes.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
