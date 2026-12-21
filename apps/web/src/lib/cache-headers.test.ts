import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Without these headers browsers and phones may keep an old copy of the
// pages after a release, and users go on seeing the old M4OS.
describe('render.yaml caching headers for the website', () => {
  const render = readFileSync(path.resolve(__dirname, '../../../../render.yaml'), 'utf8');
  const web = render.slice(render.search(/name: engineeringos-web\n/));
  const rule = (p: string, value: string) =>
    new RegExp(`path: ${p.replace(/[.*/]/g, '\\$&')}\\n\\s+name: Cache-Control\\n\\s+value: ${value.replace(/[.,]/g, '\\$&')}\\n`);

  it('pages are checked with the server on every load', () => {
    expect(web).toMatch(rule('/*', 'no-cache'));
  });

  it('hashed build files are kept for a year', () => {
    expect(web).toMatch(rule('/assets/*', 'public, max-age=31536000, immutable'));
  });

  it('specific paths come before /*, because Render uses the first rule that matches', () => {
    const at = (p: string) => web.search(new RegExp(`path: ${p.replace(/[.*/]/g, '\\$&')}\\n\\s+name: Cache-Control`));
    expect(at('/assets/*')).toBeGreaterThan(-1);
    expect(at('/assets/*')).toBeLessThan(at('/*'));
    expect(at('/version.json')).toBeLessThan(at('/*'));
  });

  it('version.json is never stored', () => {
    expect(web).toMatch(rule('/version.json', 'no-store'));
  });
});
