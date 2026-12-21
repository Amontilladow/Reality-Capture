import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARKETING_PAGES, publishedPages } from './page-registry';
import { PRIVATE_PREFIXES } from './seo';

const read = (rel: string) => readFileSync(path.resolve(__dirname, rel), 'utf8');

// render.yaml replaced its catch-all rewrite with explicit rules, so a route
// added to App.tsx without a matching rule would 404 for real users. This
// test makes that mistake fail CI instead of production.
describe('render.yaml routing matches App.tsx', () => {
  const app = read('../App.tsx');
  const render = read('../../../../render.yaml');
  // Production service name, or the preview-only Blueprint's name (same routes and headers).
  const start = render.search(/name: (engineeringos-web|m4os-seo-preview-web)\n/);
  it('finds the static-site block in render.yaml', () => expect(start).toBeGreaterThan(-1));
  const web = render.slice(start);
  const sources = [...web.matchAll(/source: (\S+)/g)].map((m) => m[1]);

  const appPaths = [...app.matchAll(/<Route path="([^"*]+)"/g)].map((m) => m[1]);
  const topLevel = (p: string) => '/' + p.split('/').filter(Boolean)[0];

  it('every top-level App.tsx route has a rewrite rule', () => {
    const marketing = new Set(publishedPages().map((p) => p.path));
    for (const p of appPaths) {
      if (p === '/') continue;
      const top = topLevel(p);
      const covered = sources.includes(top) || (marketing.has(p) && sources.includes(p));
      expect(covered, `no render.yaml rewrite for ${p}`).toBe(true);
      if (p.split('/').filter(Boolean).length > 1 && !marketing.has(p)) {
        expect(sources.includes(`${top}/*`), `no ${top}/* rewrite for ${p}`).toBe(true);
      }
    }
  });

  it('unpublished drafts have no route, no rewrite and no App.tsx entry', () => {
    for (const p of MARKETING_PAGES.filter((x) => x.draft)) {
      expect(sources).not.toContain(p.path);
      expect(app).not.toContain(`path="${p.path}"`);
    }
  });

  it('there is no catch-all rewrite', () => {
    expect(sources).not.toContain('/*');
  });

  it('every private prefix has a noindex header', () => {
    for (const prefix of PRIVATE_PREFIXES) {
      expect(web).toMatch(new RegExp(`path: ${prefix}\\n\\s+name: X-Robots-Tag`));
    }
  });

  // These two build outputs are served directly by Render when requested by
  // name (static files win over rewrites and the 404 fallback), so they need
  // their own noindex header, not just the meta tag inside the file.
  it.each(['/app-shell.html', '/404.html'])('%s has its own X-Robots-Tag noindex header', (file) => {
    expect(web).toMatch(new RegExp(`path: ${file.replace('.', '\\.')}\\n\\s+name: X-Robots-Tag\\n\\s+value: noindex, nofollow`));
  });
});
