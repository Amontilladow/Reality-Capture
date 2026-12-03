-- READ-ONLY verification: runtime database role and row-level security.
-- Run by the owner against production with the API RUNTIME credential (the one DB_USER=app_user uses),
-- then again with the migrator credential for section C. Nothing here writes: the whole script is one
-- READ ONLY transaction that is rolled back. Paste the full output back for review.
--
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f 01_runtime_role_and_rls.sql
--
-- Tested only on disposable local databases with synthetic data.
BEGIN READ ONLY;

\echo '== A1. Who am I (expected: app_user | f | f | f)'
SELECT current_user AS who, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb
FROM pg_roles r WHERE r.rolname = current_user;

\echo '== A2. Roles the runtime role belongs to (expected: no rows; a row naming a BYPASSRLS role is a finding)'
SELECT g.rolname AS member_of, g.rolbypassrls, g.rolsuper, m.inherit_option, m.set_option
FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles r ON r.oid = m.member
WHERE r.rolname = current_user;

\echo '== A3. Does app_bypass_rls exist, and who can use it (expected: no rows, because migration 057 notes it may never have been created)'
SELECT r.rolname, r.rolbypassrls, r.rolcanlogin,
       (SELECT string_agg(m.rolname, ',') FROM pg_auth_members am JOIN pg_roles m ON m.oid = am.member WHERE am.roleid = r.oid) AS members
FROM pg_roles r WHERE r.rolname = 'app_bypass_rls';

\echo '== A4. Table owners (expected: owner is NOT app_user and NOT the runtime role)'
SELECT pg_get_userbyid(c.relowner) AS owner, count(*) AS tables
FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace GROUP BY 1 ORDER BY 2 DESC;

\echo '== A5. Tables where the runtime role is the owner (expected: no rows)'
SELECT c.relname FROM pg_class c
WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND pg_get_userbyid(c.relowner) = current_user;

\echo '== B1. Tables with RLS enabled but NOT forced (expected: no rows)'
SELECT relname FROM pg_class
WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND relrowsecurity AND NOT relforcerowsecurity ORDER BY 1;

\echo '== B2. Tables with a company_id column and RLS NOT enabled (review each; expected: only deliberate platform tables)'
SELECT c.relname FROM pg_class c
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND NOT c.relrowsecurity ORDER BY 1;

\echo '== B3. Tenant policies NOT guarded against an empty company setting (migration 052 CASE form). Listed for review.'
SELECT tablename, policyname, left(qual, 160) AS qual FROM pg_policies
WHERE schemaname = 'public' AND policyname = 'tenant_isolation' AND qual NOT ILIKE '%CASE%' ORDER BY 1;

\echo '== B4. Policy count per table (expected: at least tenant_isolation + system_bypass on tenant tables)'
SELECT tablename, count(*) AS policies, string_agg(policyname, ',' ORDER BY policyname) AS names
FROM pg_policies WHERE schemaname = 'public' GROUP BY 1 ORDER BY 1;

\echo '== B5. Effective privileges of the runtime role on audit_log (expected: no UPDATE, no DELETE)'
SELECT has_table_privilege(current_user, 'audit_log', 'SELECT') AS can_select,
       has_table_privilege(current_user, 'audit_log', 'INSERT') AS can_insert,
       has_table_privilege(current_user, 'audit_log', 'UPDATE') AS can_update,
       has_table_privilege(current_user, 'audit_log', 'DELETE') AS can_delete;

\echo '== B6. Does the runtime role hold the built-in read-all or write-all data roles (expected: false | false)'
SELECT pg_has_role(current_user, 'pg_read_all_data', 'USAGE') AS read_all_data,
       pg_has_role(current_user, 'pg_write_all_data', 'USAGE') AS write_all_data;

\echo '== C1. Login roles that exist (review: only the runtime role and the migrator should log in)'
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolcanlogin AND rolname !~ '^pg_' ORDER BY 1;

\echo '== C2. Default privileges (expected: grants to the runtime role come from migration 052)'
SELECT pg_get_userbyid(d.defaclrole) AS grantor, d.defaclobjtype AS objtype, d.defaclacl::text FROM pg_default_acl d ORDER BY 1, 2;

\echo '== D1. Black-box RLS control: rows of companies visible with NO tenant context (expected: 0. Any other number means RLS is not applied to this connection)'
SELECT count(*) AS companies_visible_without_tenant_context FROM companies;

\echo '== D2. Same with a tenant id that matches nothing (expected: 0)'
SELECT set_config('app.current_company_id', '00000000-0000-0000-0000-000000000000', true) IS NOT NULL AS context_set;
SELECT count(*) AS companies_visible_to_a_nonexistent_tenant FROM companies;

ROLLBACK;
