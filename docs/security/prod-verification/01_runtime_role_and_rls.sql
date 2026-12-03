-- READ-ONLY verification: runtime database role and row-level security.   (revision 2, 3 December 2026)
-- NOT APPROVED FOR EXECUTION. Run only after the owner has reviewed this source and given written approval.
--
-- Run with the API RUNTIME credential (the role the running API connects as; expected name app_user).
-- Sections A and B and D are meaningful only for the runtime role. Section C may be repeated with the
-- migrator credential. Nothing here writes: the whole script is one READ ONLY transaction that is rolled back.
--
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f 01_runtime_role_and_rls.sql
--
-- Scope and limits (read before relying on the output):
--  1. Tables of the public schema, ordinary AND partitioned (relkind r and p). A partitioned parent and each
--     of its partitions are separate objects: row-level security on a parent does NOT protect a query made
--     directly against a partition, so partitions are listed and checked too (B0, B1, B2). The repository
--     migrations create no partitioned table today, so B0 is expected to return no rows.
--  2. Catalog checks (A, B, C) show configuration. They do not prove behaviour. The only behavioural evidence
--     in this script is section D (a black-box probe on one table, companies).
--  3. B3 is an INDICATOR, not proof: it is a text match on the policy expression and says nothing about
--     whether a policy is correct. A policy it lists is not necessarily unsafe, and a policy it does not
--     list is not necessarily safe.
--  4. PostgreSQL 14 or later is assumed for the built-in roles in B6; the script degrades to NULL there
--     and uses no catalog column introduced after PostgreSQL 12, so it runs on 12 or later.
-- Tested only on disposable local databases with synthetic data (PostgreSQL 16).
BEGIN READ ONLY;

\echo '== 0. Environment (record this with the output)'
SELECT current_database() AS database, current_user AS connected_as,
       current_setting('server_version') AS server_version,
       current_setting('transaction_read_only') AS read_only_transaction;

\echo '== A1. Who am I (columns: who | rolsuper | rolbypassrls | rolcreaterole | rolcreatedb. Expected for the runtime role: app_user | f | f | f | f)'
SELECT current_user AS who, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb
FROM pg_roles r WHERE r.rolname = current_user;

\echo '== A2. Roles the runtime role belongs to (expected: no rows; a row naming a BYPASSRLS or superuser role is a finding; rolinherit shows whether the privilege is inherited automatically)'
SELECT g.rolname AS member_of, g.rolbypassrls, g.rolsuper, r.rolinherit AS member_inherits
FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles r ON r.oid = m.member
WHERE r.rolname = current_user;

\echo '== A3. Does app_bypass_rls exist, and who can use it (expected: no rows, because migration 057 notes it may never have been created)'
SELECT r.rolname, r.rolbypassrls, r.rolcanlogin,
       (SELECT string_agg(m.rolname, ',') FROM pg_auth_members am JOIN pg_roles m ON m.oid = am.member WHERE am.roleid = r.oid) AS members
FROM pg_roles r WHERE r.rolname = 'app_bypass_rls';

\echo '== A4. Table owners, ordinary and partitioned (expected: the owner is NOT the runtime role)'
SELECT pg_get_userbyid(c.relowner) AS owner, count(*) AS tables
FROM pg_class c WHERE c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace GROUP BY 1 ORDER BY 2 DESC;

\echo '== A5. Tables where the runtime role is the owner (expected: no rows)'
SELECT c.relname, c.relkind FROM pg_class c
WHERE c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace AND pg_get_userbyid(c.relowner) = current_user ORDER BY 1;

\echo '== B0. Partitioned tables and partitions (expected today: no rows; any row means B1 and B2 below cover them and each needs review)'
SELECT c.relname, c.relkind, c.relispartition,
       (SELECT p.relname FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent WHERE i.inhrelid = c.oid) AS parent
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND (c.relkind = 'p' OR c.relispartition) ORDER BY 1;

\echo '== B1. Tables (ordinary, partitioned, partitions) with RLS enabled but NOT forced (expected: no rows)'
SELECT relname, relkind, relispartition FROM pg_class
WHERE relkind IN ('r', 'p') AND relnamespace = 'public'::regnamespace AND relrowsecurity AND NOT relforcerowsecurity ORDER BY 1;

\echo '== B2. Tables (ordinary, partitioned, partitions) with a company_id column and RLS NOT enabled (review each; expected: only deliberate platform tables)'
SELECT c.relname, c.relkind, c.relispartition FROM pg_class c
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
WHERE c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace AND NOT c.relrowsecurity ORDER BY 1;

\echo '== B3. INDICATOR ONLY, NOT PROOF: tenant_isolation policies whose expression does not contain the word CASE (the migration 052 form that guards an empty company setting). Listed for review; it neither proves nor disproves that any policy is safe.'
SELECT tablename, policyname, left(qual, 160) AS qual FROM pg_policies
WHERE schemaname = 'public' AND policyname = 'tenant_isolation' AND qual NOT ILIKE '%CASE%' ORDER BY 1;

\echo '== B4. Policy count per table (expected: at least tenant_isolation + system_bypass on tenant tables)'
SELECT tablename, count(*) AS policies, string_agg(policyname, ',' ORDER BY policyname) AS names
FROM pg_policies WHERE schemaname = 'public' GROUP BY 1 ORDER BY 1;

\echo '== B5. Effective privileges of the runtime role on audit_log (expected: no UPDATE, no DELETE)'
SELECT has_table_privilege(current_user, to_regclass('audit_log'), 'SELECT') AS can_select,
       has_table_privilege(current_user, to_regclass('audit_log'), 'INSERT') AS can_insert,
       has_table_privilege(current_user, to_regclass('audit_log'), 'UPDATE') AS can_update,
       has_table_privilege(current_user, to_regclass('audit_log'), 'DELETE') AS can_delete;

\echo '== B6. Does the runtime role hold the built-in read-all or write-all data roles (expected: false | false; NULL means the server predates these roles)'
SELECT CASE WHEN to_regrole('pg_read_all_data')  IS NULL THEN NULL ELSE pg_has_role(current_user, 'pg_read_all_data',  'USAGE') END AS read_all_data,
       CASE WHEN to_regrole('pg_write_all_data') IS NULL THEN NULL ELSE pg_has_role(current_user, 'pg_write_all_data', 'USAGE') END AS write_all_data;

\echo '== C1. Login roles that exist (review: only the runtime role and the migrator should log in)'
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolcanlogin AND rolname !~ '^pg_' ORDER BY 1;

\echo '== C2. Default privileges (expected: grants to the runtime role come from migration 052)'
SELECT pg_get_userbyid(d.defaclrole) AS grantor, d.defaclobjtype AS objtype, d.defaclacl::text FROM pg_default_acl d ORDER BY 1, 2;

\echo '== D1. Black-box RLS control (the only behavioural evidence here, one table): rows of companies visible with NO tenant context (expected: 0. Any other number means RLS is not applied to this connection)'
SELECT count(*) AS companies_visible_without_tenant_context FROM companies;

\echo '== D2. Same with a tenant id that matches nothing (expected: 0)'
SELECT set_config('app.current_company_id', '00000000-0000-0000-0000-000000000000', true) IS NOT NULL AS context_set;
SELECT count(*) AS companies_visible_to_a_nonexistent_tenant FROM companies;

ROLLBACK;
