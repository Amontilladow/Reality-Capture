-- READ-ONLY schema fingerprint of the public schema, for comparing production with the schema that
-- migrations 001..N produce on a disposable database. The first lines are one summary per section
-- (row count and an md5 of the normalised content); the rest is the content itself. Compare the SECTION
-- lines first and diff the content only for sections that differ. The runtime role is enough to run it.
--
--   psql "<connection string>" -At -v ON_ERROR_STOP=1 -f 02_schema_fingerprint.sql > prod_fingerprint.txt
--
-- Only catalog metadata is read (no application table rows). One READ ONLY transaction, rolled back.
-- Tested on disposable local databases with synthetic data.
BEGIN READ ONLY;

WITH items(section, item) AS (
  SELECT 'columns', c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
         || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped AND c.relname <> '_migrations'
  UNION ALL
  SELECT 'constraints', c.relname || ' ' || co.conname || ' ' || pg_get_constraintdef(co.oid)
  FROM pg_constraint co JOIN pg_class c ON c.oid = co.conrelid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname <> '_migrations'
  UNION ALL
  SELECT 'indexes', tablename || ' ' || indexname || ' ' || regexp_replace(indexdef, '^CREATE (UNIQUE )?INDEX \S+', 'CREATE \1INDEX')
  FROM pg_indexes WHERE schemaname = 'public' AND tablename <> '_migrations'
  UNION ALL
  SELECT 'policies', tablename || ' ' || policyname || ' ' || cmd || ' USING ' || coalesce(qual, '-') || ' CHECK ' || coalesce(with_check, '-')
  FROM pg_policies WHERE schemaname = 'public'
  UNION ALL
  SELECT 'rls', relname || ' rls=' || relrowsecurity || ' force=' || relforcerowsecurity
  FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND relname <> '_migrations'
  UNION ALL
  SELECT 'grants', c.relname || ' ' || coalesce(pg_get_userbyid(a.grantee), 'PUBLIC') || ' ' || string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
  FROM pg_class c, LATERAL aclexplode(c.relacl) a
  WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.relname <> '_migrations' AND a.grantee <> c.relowner
  GROUP BY c.relname, a.grantee
  UNION ALL
  SELECT 'functions', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') md5=' || md5(pg_get_functiondef(p.oid))
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p')
  UNION ALL
  SELECT 'triggers', c.relname || ' ' || t.tgname
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
), sums AS (
  SELECT section, count(*) AS n, md5(string_agg(item, E'\n' ORDER BY item)) AS h FROM items GROUP BY section
)
SELECT line FROM (
  SELECT 0 AS o, 'SECTION ' || section || ' count=' || n || ' md5=' || h AS line FROM sums
  UNION ALL
  SELECT 1, section || '|' || item FROM items
) x ORDER BY o, line;

ROLLBACK;
