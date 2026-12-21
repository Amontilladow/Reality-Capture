BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Today board: "Can't make it" decisions. One row records that a user
-- deferred (declined here) one item of their own day: a calendar event, task,
-- inspection or deadline. It never changes an external calendar. For a
-- personal task with a new date, the service also moves the task's due date
-- and keeps the previous one here so the deferral can be undone.
-- Additive: one new table, tenant-isolated like the other workforce tables.
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS today_deferrals (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key          TEXT         NOT NULL,
  source            VARCHAR(30)  NOT NULL,
  item_id           TEXT         NOT NULL,
  local_date        DATE         NOT NULL,
  reason            TEXT,
  new_date          DATE,
  previous_due_date DATE,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  undone_at         TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_today_deferrals_active
  ON today_deferrals (user_id, item_key, local_date) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_today_deferrals_user_date ON today_deferrals (user_id, local_date);

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY['today_deferrals'];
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

INSERT INTO _migrations (filename) VALUES ('110_today_board_deferrals.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
