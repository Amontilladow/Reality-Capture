BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Today reminders: a record that a reminder for one item at one local time
-- was already sent to a user, so the five-minute scheduler never sends the
-- same reminder twice. A rescheduled item has a new local_time and so is
-- reminded again. Rows older than a week are deleted by the scheduler.
-- Additive: one new table, tenant-isolated like the other workforce tables.
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS today_reminders_sent (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key    TEXT         NOT NULL,
  local_date  DATE         NOT NULL,
  local_time  TEXT         NOT NULL,
  sent_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_today_reminders_sent
  ON today_reminders_sent (user_id, item_key, local_date, local_time);
CREATE INDEX IF NOT EXISTS idx_today_reminders_sent_at ON today_reminders_sent (sent_at);

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY['today_reminders_sent'];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = current_setting(''app.current_company_id'', true)::UUID)',
      t
    );
  END LOOP;
END $$;

INSERT INTO _migrations (filename) VALUES ('111_today_reminders_sent.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
