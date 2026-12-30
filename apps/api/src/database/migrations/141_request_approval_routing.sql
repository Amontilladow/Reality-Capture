BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 141: who approves company requests (owner, 27 Dec 2026).
--   IT service: Engineering Manager (or Super Admin), then Operations Manager. No other approval.
--   Leave: the first step is the requester's Direct Manager (it was the Department head, which reached
--   nobody when no one was named for that role).
-- Pending requests are re-routed so they reach the right person. Finished requests are not touched, and
-- signed steps are kept.
-- Rollback: docs/security/rollback/141_down.sql (types only; re-routed steps stay).
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE request_types  NO FORCE ROW LEVEL SECURITY;
ALTER TABLE requests       NO FORCE ROW LEVEL SECURITY;
ALTER TABLE request_steps  NO FORCE ROW LEVEL SECURITY;
ALTER TABLE request_events NO FORCE ROW LEVEL SECURITY;
ALTER TABLE users          NO FORCE ROW LEVEL SECURITY;
ALTER TABLE workforce_reporting_lines NO FORCE ROW LEVEL SECURITY;

UPDATE request_types SET updated_at = now(), chain =
  '[{"role":"engineering_manager","label":"Engineering Manager","action":"approve","optional":false},
    {"role":"operations_manager","label":"Operations Manager","action":"approve","optional":false}]'::jsonb
 WHERE kind = 'it';

UPDATE request_types t SET updated_at = now(), chain = (
  SELECT jsonb_agg(CASE WHEN e.step->>'role' = 'department_head'
                        THEN e.step || '{"role":"direct_manager","label":"Direct Manager"}'::jsonb ELSE e.step END ORDER BY e.n)
    FROM jsonb_array_elements(t.chain) WITH ORDINALITY AS e(step, n))
 WHERE t.kind = 'leave' AND t.chain @> '[{"role":"department_head"}]';

-- Leave still waiting at the Department head: hand it to the direct manager, or to the Engineering Manager
-- when no reporting line exists. An Engineering Manager's own request stays where it is.
UPDATE request_steps s SET
    role_key = CASE WHEN x.manager_id IS NULL THEN 'engineering_manager' ELSE 'direct_manager' END,
    label = 'Direct Manager', user_id = x.manager_id
  FROM (
    SELECT s2.id, m.id AS manager_id, u.company_role::text AS requester_role
      FROM request_steps s2
      JOIN requests r ON r.id = s2.request_id AND r.status = 'pending'
      JOIN request_types t ON t.id = r.type_id AND t.kind = 'leave'
      JOIN users u ON u.id = r.requester_id
      LEFT JOIN workforce_reporting_lines w ON w.user_id = r.requester_id AND w.manager_id <> r.requester_id
      LEFT JOIN users m ON m.id = w.manager_id AND m.is_active
     WHERE s2.role_key = 'department_head' AND s2.status = 'active'
  ) x
 WHERE s.id = x.id AND (x.manager_id IS NOT NULL OR x.requester_role NOT IN ('engineering_manager', 'super_admin'));

-- Pending IT requests still waiting for an approval. Ones already fully approved and waiting for the IT
-- department stay as they are.
CREATE TEMP TABLE _it_141 ON COMMIT DROP AS
  SELECT r.id, r.company_id, u.company_role::text AS requester_role,
         EXISTS (SELECT 1 FROM request_steps d WHERE d.request_id = r.id AND d.status = 'done'
                  AND d.role_key IN ('direct_manager', 'department_head', 'engineering_manager')) AS manager_done,
         EXISTS (SELECT 1 FROM request_steps d WHERE d.request_id = r.id AND d.status = 'done'
                  AND d.role_key = 'operations_manager') AS operations_done
    FROM requests r
    JOIN request_types t ON t.id = r.type_id AND t.kind = 'it'
    JOIN users u ON u.id = r.requester_id
   WHERE r.status = 'pending'
     AND EXISTS (SELECT 1 FROM request_steps a WHERE a.request_id = r.id AND a.status = 'active' AND a.action = 'approve');

DELETE FROM request_steps s USING _it_141 i WHERE s.request_id = i.id AND s.status <> 'done';

INSERT INTO request_steps (company_id, request_id, seq, role_key, label, action, status, comment)
SELECT i.company_id, i.id, COALESCE((SELECT max(seq) FROM request_steps s WHERE s.request_id = i.id), 0) + 1,
       'engineering_manager', 'Engineering Manager', 'approve',
       CASE WHEN i.requester_role IN ('engineering_manager', 'super_admin') THEN 'skipped' ELSE 'active' END,
       CASE WHEN i.requester_role IN ('engineering_manager', 'super_admin') THEN 'Skipped: the requester holds this role' END
  FROM _it_141 i WHERE NOT i.manager_done;

INSERT INTO request_steps (company_id, request_id, seq, role_key, label, action, status, comment)
SELECT i.company_id, i.id, COALESCE((SELECT max(seq) FROM request_steps s WHERE s.request_id = i.id), 0) + 1,
       'operations_manager', 'Operations Manager', 'approve',
       CASE WHEN i.requester_role IN ('operations_manager', 'civil_operations_manager', 'mep_operations_manager') THEN 'skipped'
            WHEN EXISTS (SELECT 1 FROM request_steps a WHERE a.request_id = i.id AND a.status = 'active') THEN 'waiting'
            ELSE 'active' END,
       CASE WHEN i.requester_role IN ('operations_manager', 'civil_operations_manager', 'mep_operations_manager') THEN 'Skipped: the requester holds this role' END
  FROM _it_141 i WHERE NOT i.operations_done;

-- Nothing left to approve after re-routing.
UPDATE requests r SET status = 'approved', closed_at = now(), updated_at = now()
  FROM _it_141 i
 WHERE r.id = i.id AND NOT EXISTS (SELECT 1 FROM request_steps s WHERE s.request_id = r.id AND s.status IN ('active', 'waiting'));

INSERT INTO request_events (company_id, request_id, action, detail)
SELECT company_id, id, 'rerouted', '{"reason":"approval chain changed"}'::jsonb FROM _it_141;

ALTER TABLE request_types  FORCE ROW LEVEL SECURITY;
ALTER TABLE requests       FORCE ROW LEVEL SECURITY;
ALTER TABLE request_steps  FORCE ROW LEVEL SECURITY;
ALTER TABLE request_events FORCE ROW LEVEL SECURITY;
ALTER TABLE users          FORCE ROW LEVEL SECURITY;
ALTER TABLE workforce_reporting_lines FORCE ROW LEVEL SECURITY;

INSERT INTO _migrations (filename) VALUES ('141_request_approval_routing.sql') ON CONFLICT (filename) DO NOTHING;

COMMIT;
