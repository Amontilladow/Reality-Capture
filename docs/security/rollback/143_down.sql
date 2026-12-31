-- Rollback for 143. Drops the consumed time/cost values and the list of RFIs a combined letter covers.
BEGIN;
ALTER TABLE rfi_notice_letters DROP COLUMN IF EXISTS additional_rfi_ids;
ALTER TABLE rfis DROP COLUMN IF EXISTS time_consumed_hours, DROP COLUMN IF EXISTS delay_days_to_date,
  DROP COLUMN IF EXISTS cost_incurred, DROP COLUMN IF EXISTS cost_incurred_note;
DELETE FROM _migrations WHERE filename = '143_rfi_consumed_and_combined_letters.sql';
COMMIT;
