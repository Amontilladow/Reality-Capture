import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Contract: every web URL the API builds (OAuth return redirects, share links, password reset)
// must resolve to a route that exists in App.tsx. A mismatch silently drops the user on the
// catch-all (this is how the Google Calendar callback ended up on a non-existent /workforce).
const API_SRC = path.resolve(__dirname, '../../../api/src');
const app = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const routePatterns = [...app.matchAll(/<Route path="(\/[^"*]*)"/g)].map((m) => m[1]);
const toRegex = (pattern: string) => new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, '[^/]+')}/?$`);
const resolves = (urlPath: string) => routePatterns.some((p) => toRegex(p).test(urlPath));

const apiLinks: { file: string; path: string }[] = [];
if (existsSync(API_SRC)) {
  for (const f of walk(API_SRC).filter((x) => x.endsWith('.ts') && !x.endsWith('.spec.ts'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\$\{frontendUrl\}(\/[a-z][a-z0-9\-/]*)/g)) {
      // A trailing slash means a token is appended after it.
      apiLinks.push({ file: path.relative(API_SRC, f), path: m[1].endsWith('/') ? `${m[1]}token` : m[1] });
    }
  }
}

describe('web URLs emitted by the API resolve to real application routes', () => {
  it('finds the emitted links (guards against the scan silently matching nothing)', () => {
    expect(apiLinks.length).toBeGreaterThanOrEqual(7);
  });

  it.each(apiLinks.map((l) => [l.path, l.file]))('%s (from %s)', (urlPath) => {
    expect(resolves(urlPath), `${urlPath} is emitted by the API but is not a route in App.tsx`).toBe(true);
  });

  it('the callbacks that report an outcome by query string point at the pages that read it', () => {
    const paths = new Set(apiLinks.map((l) => l.path));
    expect(paths.has('/projects/workforce')).toBe(true);
    expect(paths.has('/workforce')).toBe(false);
  });
});
