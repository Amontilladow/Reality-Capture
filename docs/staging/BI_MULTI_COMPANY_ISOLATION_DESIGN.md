# M4OS BI: multi-company isolation design and local test results (Phase 4, S1)

Date: 26 December 2026. Local throwaway PostgreSQL 16 and synthetic companies only. Nothing was applied to any shared database. Scripts in `infrastructure/staging/sql-p4/`. No migration was created; ceiling 137 unchanged.

## 1. Design

1. `bi.reader_company(role_name PK, company_id, created_at)`, owned by `bi_owner`: each reader login belongs to exactly one company.
2. `bi.session_company()`: SECURITY DEFINER, `search_path = pg_catalog`, returns the company mapped to `session_user`. Execute restricted; readers cannot call it.
3. `bi.scope_company()`: returns the mapped company only if `app.current_company_id` equals it. Manipulating the setting can therefore only remove rows, never reach another company. Readers have EXECUTE on this one only.
4. The five views (`drawing_register_status`, `open_rfis_issues`, `import_activity`, `projects`, `data_freshness`) keep the Phase 3 columns and filter every table and every join, including `site_drawing_revisions` and `drawing_release_records`, with `company_id = (SELECT bi.scope_company())` (evaluated once per query). Security barrier on, owner rights.
5. P01 also revokes the TEMPORARY right from PUBLIC. P02 registers one reader (psql only, password from environment, refuses re-mapping a login to another company). P03 recreates the views and re-grants to all registered readers. P90 removes everything cleanly.
6. Apply order on a clean database: P01, P03, P02.

## 2. Findings

1. PostgreSQL checks EXECUTE on a function called inside a view against the calling user, not the view owner, so readers need EXECUTE on `scope_company()`.
2. Dropping a view drops its grants; P03 re-grants.
3. The TEMPORARY right comes from PUBLIC; a database cloned from a template may lack the revoke, hence P01 does it.
4. Release records are made immutable by a trigger (a useful control); the poison test disables user triggers on a throwaway table only.

## 3. Local results

1. Isolation matrix M1 to M15: **98 of 98 passed**. It covers: counts equal independent counts per company; no connection option gives zero rows; another company's id gives zero rows; switching the setting after connecting, system-bypass and platform-owner flags, empty and malformed values; SET ROLE and SET SESSION AUTHORIZATION refused; writes and DDL refused with read-only both on and off; base tables, mapping table, `session_company()` and `pg_authid` unreachable; owner login and unmapped login see nothing; cross-company join poison tests; connection limit 5 per login with the other login unaffected; 15 s statement timeout; single evaluation of the scope function; ownership and privilege checks; re-registration refusal; parity of all five views with the Phase 3 views (36, 29, 14, 3, 1 rows).
2. Down script: 6 objects before, 0 after, no functions or readers left, base data untouched, re-application and idempotency passed.

## 4. Limits

Synthetic data, two companies, PostgreSQL 16 locally; not run on Render or on the staging database. The platform-wide weakness (any session can set the bypass flags) is not fixed by this; it is covered by `docs/security/RLS_BYPASS_INVENTORY.md`.
