-- Rollback for 128. Drops package names and categories; uploads, drawings and revisions are untouched
-- (packages fall back to their upload file name and no category).
BEGIN;
DROP TABLE IF EXISTS site_drawing_packages;
DROP TABLE IF EXISTS site_drawing_package_categories;
DELETE FROM _migrations WHERE filename = '128_site_drawing_packages.sql';
COMMIT;
