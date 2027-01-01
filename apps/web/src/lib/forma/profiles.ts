/**
 * Design bases, ported from the FORMA kit's code_profiles.json. The figures are service (permissible stress) loads.
 * Most are quoted without the published text in hand, so a project stays REVIEW until its engineer confirms the basis.
 */
import type { ProfileId, Project } from './types';

export interface Profile {
  title: string;
  constructionLoad: number;
  formworkSelf: number;
  minTotal?: number;
  inSitu?: { fraction: number; min: number; max: number };
  horizontalRatio: number;
  horizontalMinPerM?: number;
  hot: { strength: number; stiffness: number };
  deflRatioSecondary: number;
  deflRatioMain: number;
  deflMaxMm: number;
  /** Rate members as two-span pieces (larger moment, shear and prop reaction). */
  twoSpan: boolean;
  cantileverFactor: number;
  note: string;
}

const hot = { strength: 0.7, stiffness: 0.9 };

export const PROFILES: Record<ProfileId, Profile> = {
  M4OS_UAE_DRAFT: {
    title: 'M4OS UAE draft: BS 5975-2 intent with BS EN 12812 service loads',
    constructionLoad: 0.75, formworkSelf: 0.5, inSitu: { fraction: 0.1, min: 0.75, max: 1.75 }, horizontalRatio: 0.025,
    hot, deflRatioSecondary: 270, deflRatioMain: 480, deflMaxMm: 3, twoSpan: true, cantileverFactor: 2,
    note: 'All values under review; clause references to be confirmed from the published standards.',
  },
  BS5975: {
    title: 'BS 5975 permissible stress (kit original profile)',
    constructionLoad: 1.5, formworkSelf: 0.5, horizontalRatio: 0.025,
    hot, deflRatioSecondary: 270, deflRatioMain: 480, deflMaxMm: 3, twoSpan: false, cantileverFactor: 2,
    note: 'Values quoted without the published text.',
  },
  ACI347: {
    title: 'ACI 347 (loads from ACI 347-04, a superseded edition)',
    constructionLoad: 2.4, formworkSelf: 0.5, minTotal: 4.8, horizontalRatio: 0.02, horizontalMinPerM: 1.5,
    hot, deflRatioSecondary: 360, deflRatioMain: 480, deflMaxMm: 3, twoSpan: false, cantileverFactor: 2,
    note: 'Confirm against the current edition. Material values are not from ACI.',
  },
};

/** The project's design basis: its profile with any values an engineer changed. */
export const profileOf = (p: Project): Profile => ({ ...PROFILES[p.profile], ...p.profileEdits });
