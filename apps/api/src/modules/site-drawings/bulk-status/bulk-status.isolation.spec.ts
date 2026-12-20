import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequireCategoryAction } from '../../../common/decorators/require-category-action.decorator';

// Bulk status must stay out of the protected extraction/registration path, write only the status of a drawing's
// CURRENT revision plus audit rows, and require the same right as changing one drawing's status.
const SITE_DRAWINGS = join(__dirname, '..');
const own = readdirSync(__dirname).filter((f) => /\.ts$/.test(f) && !/\.spec\.ts$/.test(f));
const src = (f: string) => readFileSync(join(__dirname, f), 'utf8');

describe('safe bulk status isolation', () => {
  it('does not import extraction, the import processor/service, identity resolution or sync code', () => {
    const forbidden = /(\/extraction\/|site-drawing-import\.(processor|service)|drawing-identity|drawing-number|revision-conflicts|site-drawing-sync|ai-client)/;
    for (const f of own) {
      const imports = [...src(f).matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((i) => forbidden.test(i));
      expect({ f, imports }).toEqual({ f, imports: [] });
    }
  });
  it('writes only revision status, drawing current status and audit rows', () => {
    const writes = [...src('bulk-status.service.ts').matchAll(/\b(INSERT INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/g)].map((m) => m[2]);
    expect(new Set(writes)).toEqual(new Set(['site_drawing_revisions', 'site_drawings', 'audit_log']));
    expect(src('bulk-status.service.ts')).not.toMatch(/DELETE FROM/);
  });
  it('the protected extractor files do not reference bulk status', () => {
    for (const f of ['import/site-drawing-import.processor.ts', 'import/site-drawing-import.service.ts', 'drawing-identity.ts', 'drawing-number.ts']) {
      expect({ f, refs: /bulk-status|SafeBulkStatus/i.test(readFileSync(join(SITE_DRAWINGS, f), 'utf8')) }).toEqual({ f, refs: false });
    }
  });
  it('both routes require the same right as a single status change (drawings approve / manage_project_records)', () => {
    const ctl = src('bulk-status.controller.ts');
    expect((ctl.match(/@RequireCategoryAction\('drawings', 'approve', 'manage_project_records'\)/g) ?? []).length).toBe(2);
    expect(typeof RequireCategoryAction).toBe('function');
  });
});
