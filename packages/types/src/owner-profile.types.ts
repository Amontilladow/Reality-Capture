// Platform Owner profile and the public "About the Developer" page (owner's spec, 27 Dec 2026).
//
// The owner edits a DRAFT through owner-only routes (/platform/owner-profile). Publishing copies the draft into a
// PUBLISHED snapshot; the public route (/public/owner-profile) only ever returns that snapshot, run through
// toPublicOwnerProfile(), so nothing the owner has not published, and nothing outside this shape, can leave the server.
//
// No personal fact is filled in here. Every empty field shows as a clearly marked placeholder until the owner writes it.

export interface OwnerProfileExperience {
  /** Stable id so entries can be reordered and edited. */
  id: string;
  employer: string;
  position: string;
  /** Free text the owner types, e.g. "2019" or "Mar 2019". Never parsed or invented. */
  startDate: string;
  /** Empty while the role is current. */
  endDate: string;
  current: boolean;
  location: string;
  responsibilities: string[];
  achievements: string[];
}

export interface OwnerProfileProfileSection {
  /** Topic heading from the spec, e.g. "BIM management and implementation". */
  topic: string;
  /** The owner's own words. Empty until written. */
  text: string;
}

export interface OwnerProfileContent {
  displayName: string;
  /** "Founder & Platform Owner" (suggested in the owner's spec). */
  position: string;
  headline: string;
  introduction: string;
  /** Structured biography, one block per topic. */
  profile: OwnerProfileProfileSection[];
  experience: OwnerProfileExperience[];
  /** Achievements that are not tied to one employer. */
  achievements: string[];
  expertise: string[];
  productVision: string;
  productMotivation: string;
  /** Link to the main M4OS product website. */
  productUrl: string;
  contactEmail: string;
  linkedinUrl: string;
  contactLinkLabel: string;
  contactLinkUrl: string;
  /** File name the CV downloads as, e.g. "Moe-CV.pdf". */
  cvFilename: string;
  /** Extra content for the personal website at moe.m4os.com (owner's spec, 27 Dec 2026). Optional in stored rows. */
  personalSite: OwnerPersonalSite;
}

// ---------------------------------------------------------------------------------------------------------------
// Personal website (moe.m4os.com). Same draft/publish snapshot as About the Developer, so there is one source of
// truth for career facts and one owner-only editor; the site is a different presentation of it.
// ---------------------------------------------------------------------------------------------------------------

export interface OwnerKeyFact {
  /** e.g. "Engineering career since". */
  label: string;
  /** e.g. "2008". */
  value: string;
}

export interface OwnerM4osItem {
  title: string;
  text: string;
}

export interface OwnerPortfolioItem {
  id: string;
  title: string;
  /** e.g. "Project", "Technical achievement", "Product initiative". */
  kind: string;
  /** Employer or organisation the work was done for, as the owner wants it shown. */
  organisation: string;
  location: string;
  period: string;
  role: string;
  summary: string;
  /** Optional https link to the project's own official public page. */
  url: string;
  /** Optional picture of the project, uploaded by the owner (a random id; '' for none). */
  imageId: string;
  /**
   * Client or project details may be confidential. An item reaches the public site ONLY when the owner has ticked
   * that he is authorised to publish it. Unticked items stay in the draft and the owner's preview.
   */
  authorised: boolean;
}

export interface OwnerPersonalSite {
  /** Line under the name on the home page, e.g. "Engineering leader · Construction technology · Creator of M4OS". */
  tagline: string;
  /** Executive summary paragraph(s) for the home page. */
  executiveSummary: string;
  location: string;
  keyFacts: OwnerKeyFact[];
  /** Grouped competencies for the Expertise page. */
  expertiseGroups: { title: string; items: string[] }[];
  /** M4OS capabilities the owner has actually built and shipped. */
  m4osDelivered: OwnerM4osItem[];
  /** M4OS capabilities that are planned or switched off; always shown as planned, never as delivered. */
  m4osPlanned: OwnerM4osItem[];
  /** Plain-language platform architecture summary (no internal hosts, keys or infrastructure detail). */
  m4osArchitecture: string;
  education: string[];
  training: string[];
  memberships: string[];
  languages: string[];
  tools: string[];
  portfolio: OwnerPortfolioItem[];
  /** Optional second portrait for lower on the home page, uploaded by the owner (a random id; '' for none). */
  secondPhotoId: string;
  seoTitle: string;
  seoDescription: string;
}

/** What the owner's editor reads. */
export interface OwnerProfileAdminView {
  draft: OwnerProfileContent;
  hasPhoto: boolean;
  hasCv: boolean;
  cvSizeBytes: number | null;
  published: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
  /** True when the draft differs from what is published. */
  unpublishedChanges: boolean;
  /** Server switch OWNER_PROFILE_PUBLIC: while false the public route answers 404 even when published. */
  publicRouteOn: boolean;
  /** False while migration 141 is held: the editor and preview work, but nothing can be saved yet. */
  storageReady: boolean;
  /** Verified Platform Owner identity facts (read on the server, never from the browser). */
  identity: PlatformOwnerIdentity;
}

export interface PlatformOwnerIdentity {
  platform: 'M4OS';
  accessLevel: 'Platform Owner';
  /** The owner's company role, e.g. super_admin. All-project access comes from this role. */
  companyRole: string | null;
  allProjects: boolean;
  /** How the identity is assigned; shown so the owner can see it cannot be self-assigned. */
  assignedBy: 'server_configuration';
}

/** The only shape the public route returns. */
export interface OwnerProfilePublicView {
  displayName: string;
  position: string;
  headline: string;
  introduction: string;
  profile: OwnerProfileProfileSection[];
  experience: Omit<OwnerProfileExperience, 'id'>[];
  achievements: string[];
  expertise: string[];
  productVision: string;
  productMotivation: string;
  productUrl: string;
  contactEmail: string;
  linkedinUrl: string;
  contactLinkLabel: string;
  contactLinkUrl: string;
  hasPhoto: boolean;
  hasCv: boolean;
  publishedAt: string | null;
  /** Personal website content. Portfolio items appear only when the owner marked them authorised. */
  personalSite: Omit<OwnerPersonalSite, 'portfolio'> & { portfolio: Omit<OwnerPortfolioItem, 'id' | 'authorised'>[] };
}

export const OWNER_PROFILE_LIMITS = {
  short: 120,
  headline: 200,
  text: 4000,
  url: 500,
  listItem: 400,
  listItems: 30,
  experience: 40,
  profileSections: 12,
  expertise: 30,
  keyFacts: 8,
  expertiseGroups: 10,
  m4osItems: 20,
  portfolio: 40,
  photoBytes: 5 * 1024 * 1024,
  cvBytes: 10 * 1024 * 1024,
} as const;

/** Topics from the owner's spec (section 4B). Text stays empty until the owner writes it. */
export const OWNER_PROFILE_TOPICS: readonly string[] = [
  'Engineering management',
  'Construction and contracting',
  'BIM management and implementation',
  'Digital construction transformation',
  'Engineering operations and process optimization',
  'Technology and AI applied to construction',
];

/** Areas of expertise listed in the owner's spec (section 4D). */
export const OWNER_PROFILE_EXPERTISE: readonly string[] = [
  'Engineering Department Management',
  'BIM Management and ISO 19650',
  'Digital Construction',
  'Construction Technology',
  'Engineering Information Management',
  'Reality Capture',
  'AI-enabled Engineering Operations',
  'Project Coordination and Technical Governance',
];

/** The starting draft: the owner's suggested identity and topic lists, every personal fact left empty. */
export function emptyOwnerProfile(): OwnerProfileContent {
  return {
    displayName: 'Moe',
    position: 'Founder & Platform Owner',
    headline: '',
    introduction: '',
    profile: OWNER_PROFILE_TOPICS.map((topic) => ({ topic, text: '' })),
    experience: [],
    achievements: [],
    expertise: [...OWNER_PROFILE_EXPERTISE],
    productVision: '',
    productMotivation: '',
    productUrl: 'https://www.m4os.com',
    contactEmail: '',
    linkedinUrl: '',
    contactLinkLabel: '',
    contactLinkUrl: '',
    cvFilename: 'CV.pdf',
    personalSite: emptyPersonalSite(),
  };
}

export function emptyPersonalSite(): OwnerPersonalSite {
  return {
    tagline: '',
    executiveSummary: '',
    location: '',
    keyFacts: [],
    expertiseGroups: [],
    m4osDelivered: [],
    m4osPlanned: [],
    m4osArchitecture: '',
    education: [],
    training: [],
    memberships: [],
    languages: [],
    tools: [],
    portfolio: [],
    secondPhotoId: '',
    seoTitle: '',
    seoDescription: '',
  };
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown, maxItems: number, maxLen: number) =>
  Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];
// Plain https links only, with no user name or password in them. A regex rather than URL(): this package has no
// DOM or Node library types.
const HTTPS_URL = /^https:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::\d{1,5})?(?:[/?#][^\s<>"'`\\]*)?$/i;
const httpsUrl = (v: unknown) => {
  const s = str(v, OWNER_PROFILE_LIMITS.url);
  return s && HTTPS_URL.test(s) ? s : '';
};
const urlHost = (u: string) => (HTTPS_URL.exec(u)?.[1] ?? '').toLowerCase();
const email = (v: unknown) => {
  const s = str(v, 254);
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(s) ? s : '';
};
const linkedin = (v: unknown) => {
  const u = httpsUrl(v);
  if (!u) return '';
  const host = urlHost(u);
  return host === 'linkedin.com' || host.endsWith('.linkedin.com') ? u : '';
};
const cvName = (v: unknown) => {
  const s = str(v, OWNER_PROFILE_LIMITS.short).replace(/[^A-Za-z0-9 ._()-]/g, '').trim();
  if (!s) return 'CV.pdf';
  return /\.pdf$/i.test(s) ? s : `${s}.pdf`;
};

/** Site picture ids are random UUIDs made by the server; anything else is dropped. */
const OWNER_IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isOwnerImageId = (v: unknown): v is string => typeof v === 'string' && OWNER_IMAGE_ID.test(v);
const imageId = (v: unknown) => (typeof v === 'string' && OWNER_IMAGE_ID.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : '');

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const items = (v: unknown, max: number) =>
  Array.isArray(v)
    ? (v as unknown[]).slice(0, max).map((x) => {
      const o = obj(x);
      return { title: str(o.title, OWNER_PROFILE_LIMITS.short), text: str(o.text, OWNER_PROFILE_LIMITS.text) };
    }).filter((x) => x.title)
    : [];

/** Normalises the personal-website block. Missing in rows saved before it existed, so every part defaults. */
export function normalisePersonalSite(raw: unknown): OwnerPersonalSite {
  const r = obj(raw);
  const L = OWNER_PROFILE_LIMITS;
  return {
    tagline: str(r.tagline, L.headline),
    executiveSummary: str(r.executiveSummary, L.text),
    location: str(r.location, L.short),
    keyFacts: Array.isArray(r.keyFacts)
      ? (r.keyFacts as unknown[]).slice(0, L.keyFacts).map((k) => {
        const o = obj(k);
        return { label: str(o.label, L.short), value: str(o.value, 40) };
      }).filter((k) => k.label && k.value)
      : [],
    expertiseGroups: Array.isArray(r.expertiseGroups)
      ? (r.expertiseGroups as unknown[]).slice(0, L.expertiseGroups).map((g) => {
        const o = obj(g);
        return { title: str(o.title, L.short), items: list(o.items, L.listItems, L.short) };
      }).filter((g) => g.title && g.items.length > 0)
      : [],
    m4osDelivered: items(r.m4osDelivered, L.m4osItems),
    m4osPlanned: items(r.m4osPlanned, L.m4osItems),
    m4osArchitecture: str(r.m4osArchitecture, L.text),
    education: list(r.education, L.listItems, L.listItem),
    training: list(r.training, L.listItems, L.listItem),
    memberships: list(r.memberships, L.listItems, L.listItem),
    languages: list(r.languages, 10, 40),
    tools: list(r.tools, L.listItems, L.short),
    portfolio: Array.isArray(r.portfolio)
      ? (r.portfolio as unknown[]).slice(0, L.portfolio).map((p, i) => {
        const o = obj(p);
        return {
          id: str(o.id, 64).replace(/[^A-Za-z0-9_-]/g, '') || `pf-${i + 1}`,
          title: str(o.title, L.short),
          kind: str(o.kind, 60),
          organisation: str(o.organisation, L.short),
          location: str(o.location, L.short),
          period: str(o.period, 60),
          role: str(o.role, L.short),
          summary: str(o.summary, L.text),
          url: httpsUrl(o.url),
          imageId: imageId(o.imageId),
          authorised: o.authorised === true,
        };
      }).filter((p) => p.title)
      : [],
    secondPhotoId: imageId(r.secondPhotoId),
    seoTitle: str(r.seoTitle, 70),
    seoDescription: str(r.seoDescription, 170),
  };
}

/**
 * Normalises any stored or submitted value into a valid OwnerProfileContent: trims and caps every field, keeps
 * only https links (LinkedIn only on linkedin.com), drops anything that is not part of the shape. Used on save,
 * on publish and on every public read, so a bad row can never widen what the public page shows.
 */
export function normaliseOwnerProfile(raw: unknown): OwnerProfileContent {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const L = OWNER_PROFILE_LIMITS;
  const base = emptyOwnerProfile();
  const profile = Array.isArray(r.profile)
    ? (r.profile as unknown[]).slice(0, L.profileSections).map((p) => {
      const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
      return { topic: str(o.topic, L.short), text: str(o.text, L.text) };
    }).filter((p) => p.topic)
    : base.profile;
  const experience = Array.isArray(r.experience)
    ? (r.experience as unknown[]).slice(0, L.experience).map((e, i) => {
      const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
      const id = str(o.id, 64).replace(/[^A-Za-z0-9_-]/g, '') || `exp-${i + 1}`;
      const current = o.current === true;
      return {
        id,
        employer: str(o.employer, L.short),
        position: str(o.position, L.short),
        startDate: str(o.startDate, 40),
        endDate: current ? '' : str(o.endDate, 40),
        current,
        location: str(o.location, L.short),
        responsibilities: list(o.responsibilities, L.listItems, L.listItem),
        achievements: list(o.achievements, L.listItems, L.listItem),
      };
    })
    : [];
  return {
    displayName: str(r.displayName, L.short) || base.displayName,
    position: str(r.position, L.short),
    headline: str(r.headline, L.headline),
    introduction: str(r.introduction, L.text),
    profile,
    experience,
    achievements: list(r.achievements, L.listItems, L.listItem),
    expertise: Array.isArray(r.expertise) ? list(r.expertise, L.expertise, L.short) : base.expertise,
    productVision: str(r.productVision, L.text),
    productMotivation: str(r.productMotivation, L.text),
    productUrl: httpsUrl(r.productUrl),
    contactEmail: email(r.contactEmail),
    linkedinUrl: linkedin(r.linkedinUrl),
    contactLinkLabel: str(r.contactLinkLabel, L.short),
    contactLinkUrl: httpsUrl(r.contactLinkUrl),
    cvFilename: cvName(r.cvFilename),
    personalSite: normalisePersonalSite(r.personalSite),
  };
}

/** The public shape: a fixed whitelist of the published content. Experience ids are internal and left out. */
export function toPublicOwnerProfile(
  content: unknown,
  files: { hasPhoto: boolean; hasCv: boolean; publishedAt: string | null },
): OwnerProfilePublicView {
  const c = normaliseOwnerProfile(content);
  return {
    displayName: c.displayName,
    position: c.position,
    headline: c.headline,
    introduction: c.introduction,
    profile: c.profile,
    experience: c.experience.map(({ id: _id, ...e }) => e),
    achievements: c.achievements,
    expertise: c.expertise,
    productVision: c.productVision,
    productMotivation: c.productMotivation,
    productUrl: c.productUrl,
    contactEmail: c.contactEmail,
    linkedinUrl: c.linkedinUrl,
    contactLinkLabel: c.contactLinkLabel,
    contactLinkUrl: c.contactLinkUrl,
    hasPhoto: files.hasPhoto,
    hasCv: files.hasCv,
    publishedAt: files.publishedAt,
    personalSite: {
      ...c.personalSite,
      // Confidentiality: only items the owner marked as authorised to publish, without internal id or flag.
      portfolio: c.personalSite.portfolio
        .filter((p) => p.authorised)
        .map(({ id: _id, authorised: _a, ...p }) => p),
    },
  };
}

/** Every site picture a profile refers to. publicOnly: only those the public page shows (authorised items). */
export function ownerProfileImageIds(content: unknown, publicOnly = false): string[] {
  const site = normaliseOwnerProfile(content).personalSite;
  const ids = site.portfolio.filter((p) => !publicOnly || p.authorised).map((p) => p.imageId);
  return [...new Set([...ids, site.secondPhotoId].filter(Boolean))];
}
