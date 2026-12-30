-- Rollback of migration 141: restores the earlier default chains. Re-routed pending requests keep their steps.
BEGIN;
ALTER TABLE request_types NO FORCE ROW LEVEL SECURITY;
UPDATE request_types SET chain =
  '[{"role":"direct_manager","label":"Direct Manager","action":"approve"},{"role":"hr_manager","label":"HR Manager","action":"approve"},
    {"role":"general_manager","label":"General Manager","action":"approve"},{"role":"it_manager","label":"IT Department","action":"fulfil"}]'::jsonb
 WHERE kind = 'it';
UPDATE request_types t SET chain = (SELECT jsonb_agg(CASE WHEN e.step->>'role' = 'direct_manager'
    THEN e.step || '{"role":"department_head","label":"Department head"}'::jsonb ELSE e.step END ORDER BY e.n)
    FROM jsonb_array_elements(t.chain) WITH ORDINALITY AS e(step, n)) WHERE t.kind = 'leave';
ALTER TABLE request_types FORCE ROW LEVEL SECURITY;
DELETE FROM _migrations WHERE filename = '141_request_approval_routing.sql';
COMMIT;
