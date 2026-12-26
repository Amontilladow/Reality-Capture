-- Phase 3 (staging only): gives the synthetic pilot projects the descriptive fields that bi.projects reports.
-- Additive and idempotent. Synthetic values only. 010_synthetic_data.sql is not changed.
DO $p$
BEGIN
  PERFORM set_config('app.system_bypass', 'true', true);
  UPDATE projects SET start_date = DATE '2026-01-15', expected_end_date = DATE '2027-12-31', phase = 'pre_construction'
   WHERE code = 'SYN-P1' AND (start_date IS NULL OR phase IS NULL);
  UPDATE projects SET start_date = DATE '2026-03-01', expected_end_date = DATE '2027-06-30', phase = 'structure'
   WHERE code = 'SYN-P2' AND (start_date IS NULL OR phase IS NULL);
  -- SYN-P3 deliberately keeps no dates and no phase, so that missing values are shown as missing and never invented.
END
$p$;
