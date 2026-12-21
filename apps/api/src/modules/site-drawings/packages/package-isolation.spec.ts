import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Architecture guard for the package view: it is a read-side grouping and must stay out of the protected
// extraction/registration path, in BOTH directions. The extractor must not know packages exist, and package code
// must not call into extraction, import processing or drawing registration.
const SITE_DRAWINGS = join(__dirname, '..');
const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.ts$/.test(f) && !/\.spec\.ts$/.test(f) ? [p] : [];
  });

describe('package view isolation from the protected extraction path', () => {
  const packageFiles = sourceFiles(__dirname);

  it('package code does not import extraction, the import processor/service, identity resolution or drawing registration', () => {
    expect(packageFiles.length).toBeGreaterThan(0);
    const forbidden = /(\/extraction\/|site-drawing-import\.(processor|service)|drawing-identity|drawing-number|revision-conflicts|site-drawing-sync|ai-client)/;
    for (const f of packageFiles) {
      const bad = importsOf(f).filter((i) => forbidden.test(i));
      expect({ file: f.replace(SITE_DRAWINGS, ''), bad }).toEqual({ file: f.replace(SITE_DRAWINGS, ''), bad: [] });
    }
  });

  it('the extractor, import processor and identity resolver do not reference packages', () => {
    const protectedFiles = [
      ...sourceFiles(join(SITE_DRAWINGS, 'extraction')),
      join(SITE_DRAWINGS, 'import', 'site-drawing-import.processor.ts'),
      join(SITE_DRAWINGS, 'import', 'site-drawing-import.service.ts'),
      join(SITE_DRAWINGS, 'drawing-identity.ts'),
      join(SITE_DRAWINGS, 'drawing-number.ts'),
    ];
    for (const f of protectedFiles) {
      expect({ file: f.replace(SITE_DRAWINGS, ''), refs: /site_drawing_packages|site-drawing-packages|SiteDrawingPackage|packages\//i.test(readFileSync(f, 'utf8')) })
        .toEqual({ file: f.replace(SITE_DRAWINGS, ''), refs: false });
    }
  });

  it('package SQL only reads drawings, revisions and import batches (writes are limited to the two package tables)', () => {
    const src = readFileSync(join(__dirname, 'site-drawing-packages.service.ts'), 'utf8');
    const writes = [...src.matchAll(/\b(INSERT INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/g)].map((m) => m[2]);
    expect(new Set(writes)).toEqual(new Set(['site_drawing_package_categories', 'site_drawing_packages']));
  });
});
