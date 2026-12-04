// Official company details. DO NOT invent or guess any of these values.
// null = not yet supplied/approved by the owner. A null field is never
// rendered as real data and is never emitted into structured data; pages
// that need it show a clearly marked placeholder (and are kept noindex).

export interface CompanyProfile {
  legalName: string | null;
  streetAddress: string | null;
  city: string | null;
  country: string | null;
  telephone: string | null;
  contactEmail: string | null;
  /** Verified public profile URLs (LinkedIn, YouTube ...) once they exist. */
  sameAs: string[];
}

export const COMPANY: CompanyProfile = {
  legalName: null,
  streetAddress: null,
  city: null,
  country: null,
  telephone: null,
  contactEmail: null,
  sameAs: [],
};

export function placeholder(label: string): string {
  return `[${label}: to be supplied and approved by the owner]`;
}
