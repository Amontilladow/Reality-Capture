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
  };
}
