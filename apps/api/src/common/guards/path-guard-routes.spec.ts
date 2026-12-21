import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * SiteRoleRestrictionGuard, SectionSevenViewOnlyGuard and
 * SubcontractorRfiAccessGuard match request paths (built from API_PREFIX)
 * rather than route metadata. If a controller they target were renamed,
 * the restriction would stop matching without any error. This spec fails
 * instead: every route prefix those guards name must still be declared by
 * a controller.
 */
const GUARDED_CONTROLLER_PATHS = [
  'me',
  'reports',
  'projects/:projectId/issues',
  'projects/:projectId/snag-items',
  'projects/:projectId/drawings',
  'projects/:projectId/risk',
  'projects/:projectId/reports',
  'projects/:projectId/progress-reports',
  'projects/:projectId/captures',
  'projects/:projectId/rfis',
  'projects/:projectId/qaqc',
  'projects/:projectId/submittals',
];

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return controllerFiles(full);
    return name.endsWith('.controller.ts') ? [full] : [];
  });
}

describe('path-matching restriction guards', () => {
  const declared = new Set(
    controllerFiles(join(__dirname, '../..')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/@Controller\(\s*'([^']*)'/g)].map((m) => m[1]),
    ),
  );

  it.each(GUARDED_CONTROLLER_PATHS)('targets a controller that still exists: %s', (path) => {
    expect(declared.has(path)).toBe(true);
  });

  it('targets the company summary report route', () => {
    const reports = controllerFiles(join(__dirname, '../..')).filter((f) => /@Controller\(\s*'reports'/.test(readFileSync(f, 'utf8')));
    expect(reports.some((f) => /@Get\(\s*'company-summary'/.test(readFileSync(f, 'utf8')))).toBe(true);
  });
});
