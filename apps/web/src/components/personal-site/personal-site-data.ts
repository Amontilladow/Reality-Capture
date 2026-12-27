import {
  normaliseOwnerProfile,
  type OwnerPortfolioItem,
  type OwnerProfileContent,
  type OwnerProfilePublicView,
} from '@engineeringos/types';

// Personal website (moe.m4os.com, owner's spec 27 Dec 2026). Pages, and the data shape the site renders.

export const PERSONAL_SITE_PAGES = [
  { key: 'home', path: '/', label: 'Profile' },
  { key: 'experience', path: '/experience', label: 'Experience' },
  { key: 'expertise', path: '/expertise', label: 'Expertise' },
  { key: 'm4os', path: '/m4os', label: 'M4OS' },
  { key: 'portfolio', path: '/portfolio', label: 'Portfolio' },
  { key: 'contact', path: '/contact', label: 'Contact' },
] as const;

export type PersonalSitePage = (typeof PERSONAL_SITE_PAGES)[number]['key'];

export const pageForPath = (pathname: string): PersonalSitePage | null => {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return PERSONAL_SITE_PAGES.find((p) => p.path === clean)?.key ?? null;
};

export type PersonalSitePortfolioItem = Omit<OwnerPortfolioItem, 'id' | 'authorised'> & {
  /** Present only in the owner's preview: false means the item is hidden from the public site. */
  authorised?: boolean;
};

/** The public profile, with the preview-only authorised flag allowed on portfolio items. */
export type PersonalSiteData = Omit<OwnerProfilePublicView, 'personalSite'> & {
  personalSite: Omit<OwnerProfilePublicView['personalSite'], 'portfolio'> & { portfolio: PersonalSitePortfolioItem[] };
};

const withoutId = <T extends { id: string }>(x: T): Omit<T, 'id'> => {
  const copy: Partial<T> = { ...x };
  delete copy.id;
  return copy as Omit<T, 'id'>;
};

/**
 * Owner preview only: the draft as the site would show it, but keeping every portfolio item with its authorised
 * flag so the owner sees what is held back. The public site never uses this; it reads the server's whitelist.
 */
export function previewDataFromDraft(
  draft: unknown,
  files: { hasPhoto: boolean; hasCv: boolean },
): PersonalSiteData {
  const c = normaliseOwnerProfile(draft);
  return {
    displayName: c.displayName,
    position: c.position,
    headline: c.headline,
    introduction: c.introduction,
    profile: c.profile,
    experience: c.experience.map(withoutId),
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
    publishedAt: null,
    personalSite: {
      ...c.personalSite,
      portfolio: c.personalSite.portfolio.map(withoutId),
    },
  };
}

/** True when a draft holds nothing personal yet (e.g. while migration 141 is held and nothing could be saved). */
export function isEmptyDraft(draft: unknown): boolean {
  const c = normaliseOwnerProfile(draft);
  return !c.headline && !c.introduction && c.experience.length === 0 && !c.personalSite.executiveSummary;
}

export const pageTitle = (data: Pick<PersonalSiteData, 'displayName' | 'personalSite'>, page: PersonalSitePage) => {
  const base = data.personalSite.seoTitle || data.displayName;
  const label = PERSONAL_SITE_PAGES.find((p) => p.key === page)?.label ?? '';
  return page === 'home' ? base : `${label} | ${data.displayName}`;
};

const MAX_STARTING_DRAFT_BYTES = 200 * 1024;

/**
 * Reads the owner's privately kept starting-draft file in his own browser: JSON only, size-capped, run through the
 * same normaliser the server uses, so unknown keys are dropped and every field is capped before it is shown.
 */
export async function readStartingDraft(file: Blob): Promise<OwnerProfileContent> {
  if (file.size > MAX_STARTING_DRAFT_BYTES) throw new Error('The file is too large for a profile draft.');
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not a valid starting draft (JSON).');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('That file is not a valid starting draft (JSON).');
  return normaliseOwnerProfile(raw);
}
