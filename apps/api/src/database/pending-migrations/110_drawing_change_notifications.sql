-- ══════════════════════════════════════════════════════════════════════════
-- Migration 110 (PENDING, above the approved ceiling of 108: never run by the
-- production runner until explicitly released): drawing change notifications
-- and the revision conflict review queue.
--
-- 1. drawing_change_events: the transactional OUTBOX. A row is written inside
--    the same transaction that changed a drawing's current revision, workflow
--    status or document classification, so it commits or rolls back with the
--    change. A worker turns committed events into notifications afterwards.
--    UNIQUE (company_id, idempotency_key) makes a re-emitted event a no-op.
-- 2. drawing_change_event_recipients: the RECIPIENT SNAPSHOT. Rows are written in
--    the same transaction as the event, from the project's membership AT THAT
--    MOMENT (active users 'pending'; inactive users recorded as skipped). The worker
--    only delivers to this snapshot, so a member added later gets nothing for an
--    earlier event and a member removed later keeps their row. The rows are then
--    updated with the outcome: the audit trail answering "why did / didn't this
--    person get notified".
-- 3. notifications.event_id / group_key: link an in-app notification to its
--    event (UNIQUE per user, so a retried job cannot create a second one) and
--    to a bulk operation (the UI groups by group_key; every drawing keeps its
--    own row, so drawing-level history is never lost).
-- 4. user_whatsapp_consent (+ _log): explicit opt-in / opt-out with timestamp,
--    source and the phone number the person confirmed. A phone number on the
--    profile is NOT consent.
-- 5. notification_whatsapp_deliveries: columns for aggregated batch messages,
--    permanent-vs-transient failure and an at-most-once 'sending' claim.
-- 6. site_drawing_revision_conflicts: same drawing number + same revision +
--    different content. Both files are preserved, neither is promoted, no
--    revision number is invented; a person with approval rights resolves it.
--
-- Every statement is idempotent. The whole file runs as one transaction.
-- ══════════════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS drawing_change_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          UUID NOT NULL REFERENCES companies(id),
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  drawing_id          UUID NOT NULL REFERENCES site_drawings(id) ON DELETE CASCADE,
  batch_id            UUID,
  event_type          TEXT NOT NULL CHECK (event_type IN ('drawing_created', 'revision_changed', 'historical_revision_added', 'workflow_status_changed', 'classification_changed')),
  drawing_number      TEXT NOT NULL,
  drawing_title       TEXT,
  revision_id         UUID,
  from_revision       TEXT,
  to_revision         TEXT,
  from_status         TEXT,
  to_status           TEXT,
  from_classification TEXT,
  to_classification   TEXT,
  source_provider     TEXT,
  actor_user_id       UUID,
  actor_label         TEXT,
  idempotency_key     TEXT NOT NULL,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'processed', 'failed')),
  attempts            INT NOT NULL DEFAULT 0,
  last_error          TEXT,
  processed_at        TIMESTAMPTZ,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_drawing_change_events_pending ON drawing_change_events (status, occurred_at) WHERE status IN ('pending', 'processing', 'failed');
CREATE INDEX IF NOT EXISTS idx_drawing_change_events_batch ON drawing_change_events (project_id, batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_drawing_change_events_drawing ON drawing_change_events (drawing_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS drawing_change_event_recipients (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id),
  event_id             UUID NOT NULL REFERENCES drawing_change_events(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  in_app_status        TEXT NOT NULL DEFAULT 'pending' CHECK (in_app_status IN ('pending', 'created', 'skipped_inactive_user')),
  notification_id      UUID REFERENCES notifications(id) ON DELETE SET NULL,
  whatsapp_status      TEXT NOT NULL DEFAULT 'pending' CHECK (whatsapp_status IN ('pending', 'queued', 'aggregated', 'skipped_not_configured', 'skipped_no_consent', 'skipped_opted_out', 'skipped_invalid_phone', 'skipped_inactive_user')),
  whatsapp_delivery_id UUID,
  snapshot_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at          TIMESTAMPTZ,
  UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_dce_recipients_user ON drawing_change_event_recipients (user_id);

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS event_id  UUID REFERENCES drawing_change_events(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS group_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_user_event ON notifications (user_id, event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_group ON notifications (user_id, group_key) WHERE group_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_whatsapp_consent (
  user_id              UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_id           UUID NOT NULL REFERENCES companies(id),
  phone_e164           TEXT,
  opted_in             BOOLEAN NOT NULL DEFAULT false,
  consented_at         TIMESTAMPTZ,
  consent_source       TEXT,
  consent_text_version TEXT,
  opted_out_at         TIMESTAMPTZ,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_whatsapp_consent_log (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action       TEXT NOT NULL CHECK (action IN ('opt_in', 'opt_out', 'phone_changed')),
  phone_e164   TEXT,
  source       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE notification_whatsapp_deliveries
  ADD COLUMN IF NOT EXISTS dispatch_key       TEXT,
  ADD COLUMN IF NOT EXISTS kind               TEXT NOT NULL DEFAULT 'notification',
  ADD COLUMN IF NOT EXISTS event_count        INT  NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS message_title      TEXT,
  ADD COLUMN IF NOT EXISTS message_body       TEXT,
  ADD COLUMN IF NOT EXISTS permanent_failure  BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS project_id         UUID,
  ADD COLUMN IF NOT EXISTS user_id            UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_whatsapp_dispatch_key ON notification_whatsapp_deliveries (dispatch_key) WHERE dispatch_key IS NOT NULL;
ALTER TABLE notification_whatsapp_deliveries DROP CONSTRAINT IF EXISTS notification_whatsapp_deliveries_status_check;
ALTER TABLE notification_whatsapp_deliveries ADD CONSTRAINT notification_whatsapp_deliveries_status_check
  CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped_not_configured', 'skipped_no_consent', 'unknown'));

CREATE TABLE IF NOT EXISTS site_drawing_revision_conflicts (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              UUID NOT NULL REFERENCES companies(id),
  project_id              UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  drawing_id              UUID NOT NULL REFERENCES site_drawings(id) ON DELETE CASCADE,
  existing_revision_id    UUID NOT NULL REFERENCES site_drawing_revisions(id) ON DELETE CASCADE,
  revision_number         TEXT NOT NULL,
  incoming_storage_key    TEXT,
  incoming_content_hash   TEXT,
  incoming_file_size      BIGINT,
  incoming_source_provider TEXT,
  incoming_source_file_id  TEXT,
  incoming_source_revision_id TEXT,
  incoming_source_web_url TEXT,
  incoming_workflow_status TEXT,
  incoming_uploaded_by    UUID,
  incoming_import_batch_id UUID,
  incoming_metadata       JSONB,
  reason                  TEXT NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'KEPT_EXISTING', 'ACCEPTED_AS_REVISION')),
  resolved_by             UUID,
  resolved_at             TIMESTAMPTZ,
  resolution_note         TEXT,
  resolved_revision_id    UUID,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_revision_conflicts_open ON site_drawing_revision_conflicts (project_id, status, created_at);
-- The same incoming file re-sent while a conflict is open must not pile up duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS uq_revision_conflicts_open_hash
  ON site_drawing_revision_conflicts (existing_revision_id, incoming_content_hash) WHERE status = 'OPEN' AND incoming_content_hash IS NOT NULL;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['drawing_change_events', 'drawing_change_event_recipients', 'user_whatsapp_consent', 'user_whatsapp_consent_log', 'site_drawing_revision_conflicts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (
      CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
      ELSE company_id = current_setting('app.current_company_id', true)::UUID END)$p$, t);
    EXECUTE format('DROP POLICY IF EXISTS system_bypass ON %I', t);
    EXECUTE format($p$CREATE POLICY system_bypass ON %I USING (current_setting('app.system_bypass', true) = 'true')$p$, t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- The application role (RLS-subject) needs the new tables explicitly, as in migrations 107 and 108.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON drawing_change_events, drawing_change_event_recipients, user_whatsapp_consent,
                                            user_whatsapp_consent_log, site_drawing_revision_conflicts TO app_user;
  END IF;
END $$;

INSERT INTO _migrations (filename)
VALUES ('110_drawing_change_notifications.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;

-- ══════════════════════════════════════════════════════════════════════════
-- Rollback (if ever needed; nothing here is referenced by migrations <= 108):
--
--   DROP TABLE IF EXISTS site_drawing_revision_conflicts, user_whatsapp_consent_log,
--     user_whatsapp_consent, drawing_change_event_recipients, drawing_change_events CASCADE;
--   ALTER TABLE notifications DROP COLUMN IF EXISTS event_id, DROP COLUMN IF EXISTS group_key;
--   ALTER TABLE notification_whatsapp_deliveries
--     DROP COLUMN IF EXISTS dispatch_key, DROP COLUMN IF EXISTS kind, DROP COLUMN IF EXISTS event_count,
--     DROP COLUMN IF EXISTS message_title, DROP COLUMN IF EXISTS message_body,
--     DROP COLUMN IF EXISTS permanent_failure, DROP COLUMN IF EXISTS project_id, DROP COLUMN IF EXISTS user_id;
-- ══════════════════════════════════════════════════════════════════════════
