-- RFIs: time and cost consumed to date (kept apart from the impact estimate), and one notice letter covering
-- several RFIs (owner, 31 Dec 2026). Additive only.
BEGIN;

ALTER TABLE rfis ADD COLUMN IF NOT EXISTS time_consumed_hours NUMERIC(10,1) CHECK (time_consumed_hours >= 0);
ALTER TABLE rfis ADD COLUMN IF NOT EXISTS delay_days_to_date  INTEGER       CHECK (delay_days_to_date >= 0);
ALTER TABLE rfis ADD COLUMN IF NOT EXISTS cost_incurred       NUMERIC(15,2) CHECK (cost_incurred >= 0);
ALTER TABLE rfis ADD COLUMN IF NOT EXISTS cost_incurred_note  TEXT;

-- The letter still belongs to one RFI (rfi_id); these are the others it covers.
ALTER TABLE rfi_notice_letters ADD COLUMN IF NOT EXISTS additional_rfi_ids UUID[] NOT NULL DEFAULT '{}';

INSERT INTO _migrations (filename) VALUES ('143_rfi_consumed_and_combined_letters.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
