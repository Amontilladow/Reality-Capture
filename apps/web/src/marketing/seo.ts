// Pure string builders for robots.txt, sitemap.xml, per-page <head> markup,
// structured data and the three HTML shells. No React and no DOM, so it runs
// identically in the build script and in unit tests.

import { COMPANY } from './company';
import {
  BRAND_NAME,
  PRODUCT_NAME,
  SITE_URL,
  absoluteUrl,
  type MarketingPage,
} from './page-registry';
import { AGENT_DISCOVERY_PATHS, CONTENT_SIGNAL } from './agent-discovery';

export const HEAD_START = '<!--SEO_HEAD_START-->';
export const HEAD_END = '<!--SEO_HEAD_END-->';
export const OUTLET = '<!--SSR_OUTLET-->';

// Three SEPARATE policies. Allowing one never implies another.

/** Policy 1, search indexing: approved crawlers, public marketing pages only. */
export const SEARCH_CRAWLERS = ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'Claude-SearchBot'];

/**
 * Policy 2, user-directed retrieval: fetchers that load a page because a
 * person asked an AI assistant about it. Public marketing pages only. Note:
 * OpenAI states robots.txt may not apply to ChatGPT-User, so this is a
 * statement of intent, not enforcement.
 */
export const USER_FETCHERS = ['ChatGPT-User', 'Claude-User'];

/**
 * Policy 3, model training and bulk dataset collection: blocked. Indexing a
 * page is NOT permission to train on it. Google-Extended and Applebot-Extended
 * are control tokens (no separate crawler), the rest are crawlers.
 */
export const TRAINING_CRAWLERS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'CCBot',
  'Bytespider',
  'Meta-ExternalAgent',
  'Applebot-Extended',
  'AI2Bot',
  'Amazonbot',
];

/** Path prefixes that are private. Served only the noindex app shell. */
export const PRIVATE_PREFIXES = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/accept-invitation',
  '/signup',
  '/register-company',
  '/pending-approval',
  '/notifications',
  '/workforce',
  '/rfi',
  '/progress-report',
  '/documents',
  '/share',
  '/projects',
];

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function indexablePages(pages: MarketingPage[]): MarketingPage[] {
  return pages.filter((p) => p.indexable);
}

/**
 * First-party static resources the public pages need in order to render. A bare
 * "Disallow: /" would also block them (and the JS/CSS bundle under /assets), so a
 * crawler could fetch an allowed page but not render it. This is the same
 * minimum list production's robots.txt already carried; it is NOT a general
 * "allow everything" rule and holds only public build output and brand images.
 */
export const PUBLIC_RESOURCES = [
  '/assets/',
  '/favicon.png',
  '/favicon.ico',
  '/favicon-48.png',
  '/favicon-144.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
  '/og-image.png',
  '/logo-mark.png',
  '/branding/reality-capture-hero-dark.webp',
  '/branding/reality-capture-hero-light.webp',
];

export function buildRobotsTxt(pages: MarketingPage[]): string {
  const allow = [
    ...indexablePages(pages).map((p) => `Allow: ${p.path === '/' ? '/$' : `${p.path}$`}`),
    'Allow: /sitemap.xml$',
    ...PUBLIC_RESOURCES.map((r) => `Allow: ${r}`),
    ...AGENT_DISCOVERY_PATHS.map((r) => `Allow: ${r}`),
  ];
  // Content Signals (contentsignals.org) say the same as the three policies
  // below, in a form agents read: index yes, answer a person's question yes,
  // train a model no.
  const rules = [`Content-Signal: ${CONTENT_SIGNAL}`, ...allow, 'Disallow: /'].join('\n');
  const group = (agents: string[], body: string) =>
    [...agents.map((a) => `User-agent: ${a}`), body].join('\n');

  return (
    [
      '# robots.txt for www.m4os.com (generated at build time from src/marketing/page-registry.ts; do not edit by hand).',
      '#',
      '# Default is deny: only the public marketing pages listed below can be crawled.',
      '# Application routes, project data, drawings, documents, token-gated share',
      '# links and APIs are never listed here and are disallowed by the final rule.',
      '#',
      '# robots.txt is a request, not access control. Private areas are protected by',
      '# authentication, noindex headers and the app shell, never by this file alone.',
      '#',
      '# Policy 1, search indexing: allowed on public marketing pages only.',
      group(SEARCH_CRAWLERS, rules),
      '',
      '# Policy 2, user-directed retrieval (a person asked an assistant about a page):',
      '# allowed on public marketing pages only.',
      group(USER_FETCHERS, rules),
      '',
      '# Policy 3, model training and bulk dataset crawlers: NOT permitted.',
      '# Indexing or retrieval permission above does not grant training use.',
      group(TRAINING_CRAWLERS, `Content-Signal: ${CONTENT_SIGNAL}\nDisallow: /`),
      '',
      '# Every other crawler: same public pages only.',
      group(['*'], rules),
      '',
      `Sitemap: ${SITE_URL}/sitemap.xml`,
      '',
    ].join('\n')
  );
}

export function buildSitemapXml(pages: MarketingPage[]): string {
  const urls = indexablePages(pages)
    .map(
      (p) =>
        `  <url>\n    <loc>${esc(absoluteUrl(p.path))}</loc>\n    <lastmod>${p.lastModified}</lastmod>\n  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

// ---- structured data -------------------------------------------------------

type Json = Record<string, unknown>;

export function buildJsonLd(page: MarketingPage): Json[] {
  const orgId = `${SITE_URL}/#organization`;
  const org: Json = {
    '@type': 'Organization',
    '@id': orgId,
    name: BRAND_NAME,
    url: `${SITE_URL}/`,
    logo: { '@type': 'ImageObject', url: `${SITE_URL}/logo-mark.png` },
  };
  // Only emit official details once the owner has supplied them.
  if (COMPANY.legalName) org.legalName = COMPANY.legalName;
  if (COMPANY.telephone) org.telephone = COMPANY.telephone;
  if (COMPANY.contactEmail) org.email = COMPANY.contactEmail;
  if (COMPANY.sameAs.length) org.sameAs = COMPANY.sameAs;
  if (COMPANY.streetAddress && COMPANY.city && COMPANY.country) {
    org.address = {
      '@type': 'PostalAddress',
      streetAddress: COMPANY.streetAddress,
      addressLocality: COMPANY.city,
      addressCountry: COMPANY.country,
    };
  }

  const blocks: Json[] = [];
  if (page.path === '/') {
    blocks.push({ '@context': 'https://schema.org', ...org });
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: BRAND_NAME,
      inLanguage: 'en',
      publisher: { '@id': orgId },
    });
    // No offers, ratings or reviews: none are verified. Only facts that are
    // visible on the page and approved in the feature matrix.
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      '@id': `${SITE_URL}/#software`,
      name: BRAND_NAME,
      url: `${SITE_URL}/`,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web browser',
      description: page.description,
      publisher: { '@id': orgId },
    });
  }
  if (page.breadcrumb.length) {
    // One label = a top-level page; two labels = child page under its parent path (/product/x).
    const parentPath = page.path.split('/').slice(0, -1).join('/') || '/';
    const trail =
      page.breadcrumb.length > 1
        ? [{ name: 'Home', path: '/' }, { name: page.breadcrumb[0], path: parentPath }, { name: page.breadcrumb[1], path: page.path }]
        : [{ name: 'Home', path: '/' }, { name: page.breadcrumb[0], path: page.path }];
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: trail.map((t, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: t.name,
        item: absoluteUrl(t.path),
      })),
    });
  }
  return blocks;
}

// ---- HTML shells -----------------------------------------------------------

function replaceBlock(template: string, start: string, end: string, replacement: string): string {
  const a = template.indexOf(start);
  const b = template.indexOf(end);
  if (a === -1 || b === -1 || b < a) {
    throw new Error(`Template is missing the ${start} ... ${end} markers`);
  }
  return template.slice(0, a) + replacement + template.slice(b + end.length);
}

function pageHead(page: MarketingPage): string {
  const url = absoluteUrl(page.path);
  const ld = buildJsonLd(page)
    .map((b) => `<script type="application/ld+json">${JSON.stringify(b).replace(/</g, '\\u003c')}</script>`)
    .join('\n    ');
  return [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
    page.indexable
      ? `<meta name="robots" content="index, follow" />`
      : `<meta name="robots" content="noindex, nofollow" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${esc(BRAND_NAME)}" />`,
    `<meta property="og:title" content="${esc(page.title)}" />`,
    `<meta property="og:description" content="${esc(page.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${SITE_URL}/og-image.png?v=2" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(page.title)}" />`,
    `<meta name="twitter:description" content="${esc(page.description)}" />`,
    `<meta name="twitter:image" content="${SITE_URL}/og-image.png?v=2" />`,
    ld,
  ]
    .filter(Boolean)
    .join('\n    ');
}

/** Prerendered public page: full head, rendered markup, app still boots. */
export function buildPageHtml(template: string, page: MarketingPage, bodyHtml: string): string {
  const withHead = replaceBlock(template, HEAD_START, HEAD_END, pageHead(page));
  if (!withHead.includes(OUTLET)) throw new Error(`Template is missing ${OUTLET}`);
  return withHead.replace(OUTLET, bodyHtml);
}

/**
 * Shell served for every private application route. noindex, no canonical,
 * no marketing metadata, empty prerender outlet.
 */
export function buildAppShellHtml(template: string): string {
  const head = [
    '<title>Reality Capture by M4OS</title>',
    '<meta name="robots" content="noindex, nofollow" />',
  ].join('\n    ');
  return replaceBlock(template, HEAD_START, HEAD_END, head).replace(OUTLET, '');
}

/** Static 404 page: no scripts, so the SPA never boots on an unknown URL. */
export function build404Html(template: string): string {
  const styleLinks = (template.match(/<link[^>]+rel="stylesheet"[^>]*>/g) ?? []).filter((l) =>
    l.includes('/assets/'),
  );
  return `<!doctype html>
<html lang="en" data-theme="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Page not found | ${esc(PRODUCT_NAME)}</title>
    <meta name="robots" content="noindex, nofollow" />
    <link rel="icon" type="image/png" href="/favicon.png" />
    ${styleLinks.join('\n    ')}
  </head>
  <body class="bg-base-950 text-ink-100">
    <!-- The same top menu as the public site, so a wrong address is not a
         dead end (user test 19 Dec 2026: the 404 page had no menu). -->
    <header style="display:flex;flex-wrap:wrap;align-items:center;gap:1.5rem;padding:1rem 1.5rem;border-bottom:1px solid rgba(255,255,255,.12);font-family:system-ui,sans-serif">
      <a href="/" style="font-weight:600;text-decoration:none">${esc(PRODUCT_NAME)}</a>
      <nav aria-label="Main" style="display:flex;flex-wrap:wrap;gap:1.25rem;font-size:.9rem">
        <a href="/product">Product</a>
        <a href="/resources">Resources</a>
        <a href="/login">Sign in</a>
      </nav>
    </header>
    <main style="max-width:36rem;margin:0 auto;padding:6rem 1.5rem;font-family:system-ui,sans-serif">
      <h1 style="font-size:2rem;font-weight:300">Page not found</h1>
      <p style="margin-top:1rem;opacity:.8">This address does not exist on www.m4os.com.</p>
      <p style="margin-top:1.5rem"><a href="/" style="text-decoration:underline">Go to the ${esc(PRODUCT_NAME)} home page</a></p>
    </main>
  </body>
</html>
`;
}
