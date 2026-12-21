import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { publishedPages } from '../marketing/page-registry';

// Without these headers browsers and phones may keep an old copy of the
// pages after a release (users go on seeing the old M4OS), or re-check every
// script and stylesheet on each load (pages open slower).
//
// Render gives a /* rule's value to every path it matches, even where a more
// specific rule for the same header exists (seen live on 21 Dec 2026). So the
// Cache-Control rules must never overlap: pages are listed one by one and
// /assets/* has its own rule.
describe('render.yaml caching headers for the website', () => {
  const render = readFileSync(path.resolve(__dirname, '../../../../render.yaml'), 'utf8');
  const web = render.slice(render.search(/name: engineeringos-web\n/));
  const rules = [...web.matchAll(/- path: (\S+)\n\s+name: Cache-Control\n\s+value: ([^\n]+)\n/g)].map((m) => ({
    path: m[1],
    value: m[2],
  }));
  const sources = [...web.matchAll(/source: (\S+)/g)].map((m) => m[1]);
  const valueFor = (p: string) => rules.find((r) => r.path === p)?.value;

  it('hashed build files are kept for a year', () => {
    expect(valueFor('/assets/*')).toBe('public, max-age=31536000, immutable');
  });

  it('has no catch-all Cache-Control rule, which would override /assets/*', () => {
    expect(rules.map((r) => r.path)).not.toContain('/*');
    expect(rules.map((r) => r.path)).not.toContain('/**/*');
  });

  it('no other Cache-Control rule can match a file under /assets/', () => {
    for (const r of rules) {
      if (r.path === '/assets/*') continue;
      expect(r.path.startsWith('/assets'), r.path).toBe(false);
      expect(['/*', '/**/*', '/*.js', '/*.css', '/**/*.js', '/**/*.css']).not.toContain(r.path);
    }
  });

  it.each(['/', '/*.html', '/**/*.html', '/version.json', '/sw.js', '/manifest.webmanifest'])(
    '%s is checked with the server on every load',
    (p) => expect(valueFor(p)).toBe('no-cache'),
  );

  it('every rewritten page path is checked with the server on every load', () => {
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) expect(valueFor(s), `no Cache-Control rule for ${s}`).toBe('no-cache');
  });

  it('every published public page is checked with the server on every load', () => {
    for (const page of publishedPages()) {
      expect(valueFor(page.path), `no Cache-Control rule for ${page.path}`).toBe('no-cache');
    }
  });
});
