// Single source of truth for every PUBLIC marketing page. robots.txt, the
// sitemap, per-page <head> tags and structured data are all generated from
// this list at build time (scripts/prerender.mjs), so they can never drift
// apart. A page that is not in this list is not public: it gets no
// prerendered HTML, no sitemap entry and no robots.txt Allow rule.
//
// Nothing here may describe functionality that has not been approved in
// docs/seo/FEATURE_VERIFICATION_MATRIX.md.

export const SITE_URL = 'https://m4os.com';
export const BRAND_NAME = 'M4OS';
export const PRODUCT_NAME = 'Reality Capture by M4OS';

export interface MarketingPage {
  /** Canonical path, no trailing slash ("/" for the home page). */
  path: string;
  title: string;
  /** Meta description, aim for <= 155 characters. */
  description: string;
  /**
   * false = prerendered with <meta name="robots" content="noindex">, left
   * out of the sitemap and robots.txt Allow list. Used for draft pages that
   * still contain owner-approval placeholders.
   */
  indexable: boolean;
  /** ISO date the content was last reviewed; drives <lastmod>. */
  lastModified: string;
  /** Breadcrumb trail labels after "Home" (empty for the home page). */
  breadcrumb: string[];
}

export const MARKETING_PAGES: MarketingPage[] = [
  {
    path: '/',
    title: 'Reality Capture by M4OS: Site Documentation & BIM Coordination',
    description:
      'Reality Capture by M4OS is an engineering and construction technology platform that ties 360° site captures, drawings, BIM models, issues and RFIs to one location.',
    indexable: true,
    lastModified: '2026-12-02',
    breadcrumb: [],
  },
  {
    path: '/product',
    title: 'Platform Overview | Reality Capture by M4OS',
    description:
      'How Reality Capture by M4OS works: capture, coordinate, resolve and report on construction sites, with every record tied to a building, level and location.',
    indexable: true,
    lastModified: '2026-12-02',
    breadcrumb: ['Platform overview'],
  },
  {
    // DRAFT: contains owner-approval placeholders, so it stays noindex and
    // out of the sitemap, and nothing links to it, until the owner supplies
    // and approves the official company information.
    path: '/about',
    title: 'About M4OS | Reality Capture by M4OS',
    description: 'About M4OS, the developer of Reality Capture by M4OS.',
    indexable: false,
    lastModified: '2026-12-02',
    breadcrumb: ['About'],
  },
];

export function absoluteUrl(path: string): string {
  return path === '/' ? `${SITE_URL}/` : `${SITE_URL}${path}`;
}
