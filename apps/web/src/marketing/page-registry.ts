// Single source of truth for every PUBLIC marketing page. robots.txt, the
// sitemap, per-page <head> tags and structured data are all generated from
// this list at build time (scripts/prerender.mjs), so they can never drift
// apart. A page that is not in this list is not public: it gets no
// prerendered HTML, no sitemap entry and no robots.txt Allow rule.
//
// Nothing here may describe functionality that has not been approved in
// docs/seo/FEATURE_VERIFICATION_MATRIX.md.

// The production canonical host is www (the apex redirects to it at the host).
// Owner decision 2026-12-03: preserve that; no apex migration in this release.
export const SITE_URL = 'https://www.m4os.com';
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
  /**
   * true = unpublished draft. Not prerendered, not routed in App.tsx, no
   * render.yaml rewrite, so the URL returns a real 404 in production. The
   * component stays in the repo so it can be published later by removing
   * this flag (and adding the matching render.yaml rule, which
   * routes.test.ts will demand).
   */
  draft?: boolean;
  /** ISO date the content was last reviewed; drives <lastmod>. */
  lastModified: string;
  /** Breadcrumb trail labels after "Home" (empty for the home page). */
  breadcrumb: string[];
}

export const MARKETING_PAGES: MarketingPage[] = [
  {
    path: '/',
    title: 'M4OS: Engineering Operations Platform for Construction',
    description:
      'M4OS brings site captures, drawings, BIM models, issues, RFIs and QA/QC records into one engineering operations platform for construction companies.',
    indexable: true,
    lastModified: '2027-01-02',
    breadcrumb: [],
  },
  {
    path: '/product',
    title: 'M4OS Engineering Platform: Capture, Coordinate, Resolve',
    description:
      'How the M4OS engineering platform works: capture, coordinate, resolve and report on construction sites, with records tied to a building, level and location.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Platform'],
  },
  {
    path: '/product/reality-capture',
    title: 'Reality Capture by M4OS: Site Capture Module',
    description:
      'Reality Capture is the M4OS module that registers 360° photos, photos and video to a building, level and location and plays back how a location changed.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Platform', 'Reality Capture'],
  },
  {
    path: '/product/drawing-management',
    title: 'Construction Drawing Management Software | M4OS',
    description:
      'Register and import construction drawings in M4OS, then pin issues and raise RFIs against them so site and office teams work from the same drawing.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Platform', 'Drawing management'],
  },
  {
    path: '/product/bim-coordination',
    title: 'BIM and Construction Coordination Platform | M4OS',
    description:
      'Upload IFC models, explore them in 3D and connect issues to model elements in M4OS, so BIM and site teams share one record. BIM features are in beta.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Platform', 'BIM coordination'],
  },
  {
    path: '/product/construction-project-management',
    title: 'Construction Project Management Software | M4OS',
    description:
      'M4OS manages the site side of construction projects: issues, snags, RFIs, QA/QC and progress reports. It does not replace scheduling or cost control.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Platform', 'Project management'],
  },
  {
    path: '/resources',
    title: 'M4OS Resources: Engineering Operations for Construction',
    description:
      'Plain-language guides from M4OS on engineering operations in construction: drawings, issues, RFIs, quality records and BIM coordination.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Resources'],
  },
  {
    path: '/resources/what-is-an-engineering-operations-platform',
    title: 'What Is an Engineering Operations Platform? | M4OS',
    description:
      'What an engineering operations platform is, what it covers in construction, how it differs from scheduling and document control, and five questions to ask.',
    indexable: true,
    lastModified: '2026-12-04',
    breadcrumb: ['Resources', 'Engineering operations platform'],
  },
  {
    path: '/demo',
    title: 'Book a Demo of M4OS | Engineering Operations Platform',
    description:
      'Book a live demo of M4OS. See site drawings, issues, RFIs, QA/QC, BIM coordination and Reality Capture on a construction project like yours.',
    indexable: true,
    lastModified: '2026-12-26',
    breadcrumb: ['Book a demo'],
  },
  {
    path: '/developers',
    title: 'M4OS Developer Docs: Public API, Webhooks and MCP',
    description:
      'Developer documentation for M4OS: the read-only Public API, API keys, pagination, rate limits, signed webhooks, the MCP endpoint and the OpenAPI file.',
    indexable: true,
    lastModified: '2026-12-26',
    breadcrumb: ['Developers'],
  },
  {
    path: '/status',
    title: 'M4OS System Status',
    description:
      'Live status of the M4OS platform: the website, the app and API, project data, file storage, background processing and the AI assistant, with 90-day uptime.',
    indexable: true,
    lastModified: '2026-12-26',
    breadcrumb: ['Status'],
  },
  {
    // UNPUBLISHED DRAFT: contains owner-approval placeholders. It is not
    // built, routed or reachable (404) until the owner supplies and approves
    // the official company information.
    path: '/about',
    title: 'About M4OS | Reality Capture by M4OS',
    description: 'About M4OS, the developer of Reality Capture by M4OS.',
    indexable: false,
    draft: true,
    lastModified: '2026-12-02',
    breadcrumb: ['About'],
  },
];

export function absoluteUrl(path: string): string {
  return path === '/' ? `${SITE_URL}/` : `${SITE_URL}${path}`;
}

export const publishedPages = (pages: MarketingPage[] = MARKETING_PAGES) => pages.filter((p) => !p.draft);
