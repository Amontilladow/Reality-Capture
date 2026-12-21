import { describe, expect, it } from 'vitest';
import { COMPANY } from './company';
import { MARKETING_PAGES, SITE_URL } from './page-registry';
import {
  PRIVATE_PREFIXES,
  PUBLIC_RESOURCES,
  SEARCH_CRAWLERS,
  TRAINING_CRAWLERS,
  USER_FETCHERS,
  buildAppShellHtml,
  buildJsonLd,
  buildPageHtml,
  buildRobotsTxt,
  buildSitemapXml,
} from './seo';

const TEMPLATE = '<html><head><!--SEO_HEAD_START--><title>x</title><!--SEO_HEAD_END--></head><body><div id="prerender"><!--SSR_OUTLET--></div><div id="root"></div></body></html>';

describe('robots.txt', () => {
  const txt = buildRobotsTxt(MARKETING_PAGES);
  const groups = txt.split(/\n\s*\n/);
  const groupFor = (agent: string) => groups.find((g) => g.split('\n').includes(`User-agent: ${agent}`)) ?? '';

  it('allows only approved search crawlers on public pages', () => {
    for (const bot of SEARCH_CRAWLERS) {
      const g = groupFor(bot);
      expect(g).toContain('Allow: /$');
      expect(g).toContain('Disallow: /');
    }
  });

  it('allows user-directed fetchers on public pages only', () => {
    for (const bot of USER_FETCHERS) {
      const g = groupFor(bot);
      expect(g).toContain('Allow: /$');
      expect(g).toContain('Disallow: /');
    }
  });

  it('keeps the three policies in disjoint groups', () => {
    const all = [...SEARCH_CRAWLERS, ...USER_FETCHERS, ...TRAINING_CRAWLERS];
    expect(new Set(all).size).toBe(all.length);
  });

  it('does not enable training crawlers', () => {
    for (const bot of TRAINING_CRAWLERS) {
      const g = groupFor(bot);
      expect(g).toContain('Disallow: /');
      expect(g).not.toContain('Allow:');
    }
  });

  it('never allows a private route or the draft page', () => {
    const allows = txt.split('\n').filter((l) => l.startsWith('Allow:'));
    for (const prefix of PRIVATE_PREFIXES) expect(allows.join('\n')).not.toContain(prefix);
    expect(allows.join('\n')).not.toContain('/about');
    expect(allows.join('\n')).not.toContain('/api');
  });

  it('lets search and retrieval crawlers fetch the render resources, but never training crawlers', () => {
    for (const bot of [...SEARCH_CRAWLERS, ...USER_FETCHERS]) {
      for (const r of PUBLIC_RESOURCES) expect(groupFor(bot), `${bot} ${r}`).toContain(`Allow: ${r}`);
    }
    for (const bot of TRAINING_CRAWLERS) expect(groupFor(bot)).not.toContain('/assets/');
  });

  it('only allows static resources, never an application or private path', () => {
    for (const r of PUBLIC_RESOURCES) {
      for (const prefix of PRIVATE_PREFIXES) expect(r.startsWith(prefix)).toBe(false);
      expect(r).not.toMatch(/api|upload|storage|signed/i);
    }
  });

  it('points to the sitemap', () => {
    expect(txt).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });
});

describe('sitemap.xml', () => {
  const xml = buildSitemapXml(MARKETING_PAGES);
  it('lists every indexable page by canonical absolute URL, and nothing else', () => {
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(MARKETING_PAGES.filter((p) => p.indexable).map((p) => (p.path === '/' ? `${SITE_URL}/` : `${SITE_URL}${p.path}`)));
    expect(xml).not.toContain('/about');
    expect(xml).not.toContain('/projects');
  });
});

describe('page and shell HTML', () => {
  it('indexable pages get index,follow, a self canonical and body markup', () => {
    const page = MARKETING_PAGES.find((p) => p.path === '/product')!;
    const html = buildPageHtml(TEMPLATE, page, '<h1>Hello</h1>');
    expect(html).toContain('content="index, follow"');
    expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/product" />`);
    expect(html).toContain('<h1>Hello</h1>');
  });

  it('draft pages are noindex', () => {
    const page = MARKETING_PAGES.find((p) => p.path === '/about')!;
    expect(buildPageHtml(TEMPLATE, page, '').toLowerCase()).toContain('content="noindex, nofollow"');
  });

  it('the private app shell is noindex, has no canonical and no content', () => {
    const html = buildAppShellHtml(TEMPLATE);
    expect(html).toContain('noindex, nofollow');
    expect(html).not.toContain('canonical');
    expect(html).not.toContain('application/ld+json');
  });
});

describe('structured data', () => {
  it('home emits Organization, WebSite and SoftwareApplication with no invented facts', () => {
    const blocks = buildJsonLd(MARKETING_PAGES[0]);
    expect(blocks.map((b) => b['@type'])).toEqual(['Organization', 'WebSite', 'SoftwareApplication']);
    const json = JSON.stringify(blocks);
    for (const forbidden of ['aggregateRating', 'review', 'offers', 'telephone', 'address', 'legalName']) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('company details appear only once supplied', () => {
    expect(COMPANY.legalName).toBeNull();
    expect(COMPANY.telephone).toBeNull();
  });

  it('product page has a breadcrumb trail', () => {
    const blocks = buildJsonLd(MARKETING_PAGES.find((p) => p.path === '/product')!);
    expect(blocks[0]['@type']).toBe('BreadcrumbList');
  });
});
