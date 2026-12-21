BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Personal tasks (user_tasks, migration 085) gain three optional features:
--   repeat_rule  daily | weekdays | weekly | monthly. Completing a repeating
--                task creates the next one, so the series carries on.
--   steps        a small checklist inside one task: [{ "text": "...", "done": false }]
--   source_url   an http(s) link back to where the task came from (an email in
--                any mail system, a document, a web page). Works without any
--                connected mailbox.
-- Additive and nullable or defaulted: existing rows and queries are unchanged.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS repeat_rule VARCHAR(10);
ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS steps       JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS source_url  TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tasks_repeat_check') THEN
    ALTER TABLE user_tasks ADD CONSTRAINT user_tasks_repeat_check
      CHECK (repeat_rule IS NULL OR repeat_rule IN ('daily', 'weekdays', 'weekly', 'monthly'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tasks_steps_check') THEN
    ALTER TABLE user_tasks ADD CONSTRAINT user_tasks_steps_check
      CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 50);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tasks_source_url_check') THEN
    ALTER TABLE user_tasks ADD CONSTRAINT user_tasks_source_url_check
      CHECK (source_url IS NULL OR (source_url ~* '^https?://' AND length(source_url) <= 2000));
  END IF;
END $$;

COMMIT;
