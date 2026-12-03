-- READ-ONLY STRUCTURAL FINGERPRINT of the public schema (revision 2, 3 December 2026).
-- NOT APPROVED FOR EXECUTION. Run only after the owner has reviewed this source and given written approval.
--
-- This is a structural fingerprint of the object classes listed below. It is NOT a complete schema
-- comparison and must not be described as one. Equal SECTION lines mean those object classes match;
-- they say nothing about the classes listed under "Not covered".
--
--   psql "<connection string>" -At -v ON_ERROR_STOP=1 -f 02_schema_fingerprint.sql > fingerprint.txt
--
-- Covered, in the comparable (environment-independent) sections:
--   relations     tables, partitioned tables and partitions, views, materialized views, sequences: kind,
--                 persistence, partition key and bound, parent, storage options, row-level security and force flags
--   columns       type, nullability, default, identity, generated, collation
--   constraints   every constraint definition
--   indexes       definitions with the index name removed from the text
--   policies      command, permissive or restrictive, the roles a policy applies to (as a count and as
--                 PUBLIC or named), USING and WITH CHECK expressions
--   triggers      full trigger definitions
--   functions     name and arguments, kind, security definer, volatility, parallel safety, per-function
--                 settings, and an md5 of the full definition (aggregates by name only)
--   views         md5 of each view and materialized view definition
--   sequences     data type, start, increment, min, max, cycle, owning column
--   types         enum labels in sort order, domains (base type, not null, default, constraints), composite types
--   extensions    name and version
-- Environment-dependent sections (printed with the prefix ENV, compare by review, role names normally differ):
--   ENV-owners, ENV-grants (table, column, sequence, function and schema privileges), ENV-default-acl
-- Not covered: table contents, row counts, statistics, comments, other schemas, event triggers, publications,
--   subscriptions, foreign data wrappers, collations and operators defined by the schema, tablespaces,
--   large objects, the _migrations table itself, and anything a migration changed outside the public schema.
-- Ordering uses the C collation so that two servers with different locales produce the same hashes.
-- Only catalog metadata is read (no application table rows). One READ ONLY transaction, rolled back.
-- Tested on disposable local databases with synthetic data (PostgreSQL 16).
BEGIN READ ONLY;

WITH rels AS (
  SELECT c.oid, c.relname, c.relkind, c.relpersistence, c.relispartition, c.relrowsecurity, c.relforcerowsecurity,
         c.reloptions, c.relowner, c.relacl
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND c.relname <> '_migrations'
), items(section, item) AS (
  SELECT 'relations', r.relname || ' kind=' || r.relkind::text || ' persistence=' || r.relpersistence::text
         || ' partition=' || r.relispartition || ' rls=' || r.relrowsecurity || ' force=' || r.relforcerowsecurity
         || coalesce(' options=' || array_to_string(r.reloptions, ','), '')
         || CASE WHEN r.relkind = 'p' THEN ' partkey=' || pg_get_partkeydef(r.oid) ELSE '' END
         || CASE WHEN r.relispartition THEN ' bound=' || pg_get_expr((SELECT relpartbound FROM pg_class WHERE oid = r.oid), r.oid)
                 || ' parent=' || (SELECT p.relname FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent WHERE i.inhrelid = r.oid) ELSE '' END
  FROM rels r
  UNION ALL
  SELECT 'columns', r.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
         || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
         || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')
         || CASE WHEN a.attidentity <> '' THEN ' IDENTITY=' || a.attidentity::text ELSE '' END
         || CASE WHEN a.attgenerated <> '' THEN ' GENERATED=' || a.attgenerated::text ELSE '' END
         || CASE WHEN a.attcollation <> 0 AND a.attcollation <> (SELECT typcollation FROM pg_type WHERE oid = a.atttypid)
                 THEN ' COLLATE=' || (SELECT collname FROM pg_collation WHERE oid = a.attcollation) ELSE '' END
  FROM rels r JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE r.relkind IN ('r', 'p', 'v', 'm')
  UNION ALL
  SELECT 'constraints', c.relname || ' ' || co.conname || ' ' || pg_get_constraintdef(co.oid)
  FROM pg_constraint co JOIN pg_class c ON c.oid = co.conrelid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname <> '_migrations'
  UNION ALL
  SELECT 'indexes', tablename || ' ' || indexname || ' ' || regexp_replace(indexdef, '^CREATE (UNIQUE )?INDEX \S+', 'CREATE \1INDEX')
  FROM pg_indexes WHERE schemaname = 'public' AND tablename <> '_migrations'
  UNION ALL
  SELECT 'policies', tablename || ' ' || policyname || ' cmd=' || cmd || ' permissive=' || permissive
         || ' roles=' || array_to_string(roles, ',') || ' USING ' || coalesce(qual, '-') || ' CHECK ' || coalesce(with_check, '-')
  FROM pg_policies WHERE schemaname = 'public'
  UNION ALL
  SELECT 'triggers', c.relname || ' ' || t.tgname || ' ' || pg_get_triggerdef(t.oid)
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'functions', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') kind=' || p.prokind::text
         || CASE WHEN p.prokind IN ('f', 'p')
                 THEN ' secdef=' || p.prosecdef || ' volatility=' || p.provolatile::text || ' parallel=' || p.proparallel::text
                      || coalesce(' config=' || array_to_string(p.proconfig, ','), '') || ' md5=' || md5(pg_get_functiondef(p.oid))
                 ELSE '' END
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')   -- skip extension-owned functions
  UNION ALL
  SELECT 'views', r.relname || ' kind=' || r.relkind::text || ' md5=' || md5(pg_get_viewdef(r.oid))
  FROM rels r WHERE r.relkind IN ('v', 'm')
  UNION ALL
  SELECT 'sequences', s.sequencename || ' ' || format_type(s.data_type, NULL) || ' start=' || s.start_value || ' inc=' || s.increment_by
         || ' min=' || s.min_value || ' max=' || s.max_value || ' cycle=' || s.cycle
         || coalesce(' owned_by=' || (SELECT t.relname || '.' || a.attname FROM pg_depend d
                                      JOIN pg_class t ON t.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
                                      WHERE d.objid = (s.schemaname || '.' || s.sequencename)::regclass AND d.deptype IN ('a', 'i') AND d.refobjsubid > 0 LIMIT 1), '')
  FROM pg_sequences s WHERE s.schemaname = 'public'
  UNION ALL
  SELECT 'types', 'enum ' || t.typname || ' labels=' || (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid)
  FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'e'
  UNION ALL
  SELECT 'types', 'domain ' || t.typname || ' base=' || format_type(t.typbasetype, t.typtypmod) || ' notnull=' || t.typnotnull
         || coalesce(' default=' || t.typdefault, '')
         || coalesce(' checks=' || (SELECT string_agg(pg_get_constraintdef(c.oid), ';' ORDER BY c.conname) FROM pg_constraint c WHERE c.contypid = t.oid), '')
  FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'd'
  UNION ALL
  SELECT 'types', 'composite ' || t.typname || ' attrs=' || (SELECT string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attnum)
                                                             FROM pg_attribute a WHERE a.attrelid = t.typrelid AND a.attnum > 0 AND NOT a.attisdropped)
  FROM pg_type t JOIN pg_class c ON c.oid = t.typrelid
  WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'c' AND c.relkind = 'c'
  UNION ALL
  SELECT 'extensions', e.extname || ' ' || e.extversion FROM pg_extension e
  UNION ALL
  -- environment-dependent sections: role names normally differ between production and a disposable database
  SELECT 'ENV-owners', r.relname || ' owner=' || pg_get_userbyid(r.relowner) FROM rels r
  UNION ALL
  SELECT 'ENV-grants', r.relname || ' ' || coalesce(pg_get_userbyid(a.grantee), 'PUBLIC') || ' ' || string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
  FROM rels r, LATERAL aclexplode(r.relacl) a WHERE a.grantee <> r.relowner GROUP BY r.relname, a.grantee
  UNION ALL
  SELECT 'ENV-grants', r.relname || '.' || at.attname || ' column ' || coalesce(pg_get_userbyid(a.grantee), 'PUBLIC') || ' ' || string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
  FROM rels r JOIN pg_attribute at ON at.attrelid = r.oid AND at.attacl IS NOT NULL, LATERAL aclexplode(at.attacl) a
  GROUP BY r.relname, at.attname, a.grantee
  UNION ALL
  SELECT 'ENV-grants', 'function ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || coalesce(pg_get_userbyid(a.grantee), 'PUBLIC') || ' ' || a.privilege_type
  FROM pg_proc p, LATERAL aclexplode(p.proacl) a WHERE p.pronamespace = 'public'::regnamespace AND a.grantee <> p.proowner
  UNION ALL
  SELECT 'ENV-grants', 'schema public ' || coalesce(pg_get_userbyid(a.grantee), 'PUBLIC') || ' ' || a.privilege_type
  FROM pg_namespace n, LATERAL aclexplode(n.nspacl) a WHERE n.oid = 'public'::regnamespace
  UNION ALL
  SELECT 'ENV-default-acl', pg_get_userbyid(d.defaclrole) || ' ' || d.defaclobjtype::text || ' ' || d.defaclacl::text
  FROM pg_default_acl d
), sums AS (
  SELECT section, count(*) AS n, md5(string_agg(item, E'\n' ORDER BY item COLLATE "C")) AS h FROM items GROUP BY section
)
SELECT line FROM (
  SELECT 0 AS o, 'SECTION ' || section || ' count=' || n || ' md5=' || h AS line FROM sums
  UNION ALL
  SELECT 1, section || '|' || item FROM items
) x ORDER BY o, line COLLATE "C";

ROLLBACK;
