BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 089: retire the Technical Director company role.
--
-- Owner's decision: Technical Director is replaced by Engineering Manager.
-- Everyone who holds it, or has it as a pending self-requested role, moves
-- to engineering_manager. The enum value itself stays (Postgres can't drop
-- an enum value without rebuilding the type); the app no longer offers or
-- accepts it (RETIRED_COMPANY_ROLES in @engineeringos/types).
-- ══════════════════════════════════════════════════════════════════════════

UPDATE users SET company_role = 'engineering_manager'
 WHERE company_role = 'technical_director';

UPDATE users SET requested_company_role = 'engineering_manager'
 WHERE requested_company_role = 'technical_director';

COMMIT;
