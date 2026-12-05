-- ══════════════════════════════════════════════════════════════════════════
-- READ-ONLY diagnostic: existing duplicate Drawing Numbers per project
--
-- NOT a migration: lives outside migrations/ and pending-migrations/, so the
-- migration runner never executes it. Run it manually, only with approval.
--
-- Mutates nothing. The transaction is declared READ ONLY (PostgreSQL itself
-- rejects any INSERT / UPDATE / DELETE / DDL / TRUNCATE inside it) and ends
-- in ROLLBACK. The single set_config() sets a transaction-local session
-- setting (GUC), not data: it is the same flag DatabaseService
-- .withSystemBypass() sets, REQUIRED because site_drawings has FORCED row-level
-- security (tenant_isolation / system_bypass policies). Without it a
-- non-superuser role would see zero rows and report a false "no duplicates".
--
-- Works BEFORE migration 109 is applied (it does not call
-- site_drawing_number_key()); the normalisation expression is identical to
-- migration 109 and to apps/api/.../drawing-number.ts.
--
-- Reads:   site_drawings (id, company_id, project_id, drawing_number,
--          drawing_title, current_workflow_status, created_at),
--          projects (id, name).
-- Groups:  (company_id, project_id, normalised drawing_number) with
--          normalised = lower(btrim(collapse-all-whitespace(drawing_number))).
-- Output:  one row per duplicate group (empty result = no duplicates).
-- ══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;

SELECT set_config('app.system_bypass', 'true', true);

SELECT
  d.company_id,
  d.project_id,
  p.name                                              AS project_name,
  lower(btrim(regexp_replace(d.drawing_number,
    '[\s   -     　﻿]+', ' ', 'g')))
                                                      AS number_key,
  count(*)                                            AS drawing_records,
  count(DISTINCT d.drawing_number) = 1                AS identical_as_entered,
  array_agg(d.id             ORDER BY d.created_at, d.id) AS drawing_ids,
  array_agg(d.drawing_number ORDER BY d.created_at, d.id) AS numbers_as_entered,
  array_agg(d.drawing_title  ORDER BY d.created_at, d.id) AS titles,
  array_agg(d.current_workflow_status ORDER BY d.created_at, d.id) AS statuses,
  min(d.created_at)                                   AS first_created_at,
  max(d.created_at)                                   AS last_created_at
FROM site_drawings d
JOIN projects p ON p.id = d.project_id
GROUP BY d.company_id, d.project_id, p.name,
         lower(btrim(regexp_replace(d.drawing_number,
           '[\s   -     　﻿]+', ' ', 'g')))
HAVING count(*) > 1
ORDER BY drawing_records DESC, d.company_id, d.project_id, number_key;

ROLLBACK;
