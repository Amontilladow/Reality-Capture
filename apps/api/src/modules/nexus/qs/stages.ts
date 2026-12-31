// Stage credit: each stage marked on an element earns its share at once, so reinforcement alone already counts.
import { NEXUS_STEEL_STAGES, type NexusShareGroup, type NexusShareTable, type NexusStage } from '@engineeringos/types';

/**
 * Starting shares, to be confirmed against the contract. Slabs and small foundations follow a published
 * rules-of-credit example; the other rows are placeholders with no source.
 */
export const DEFAULT_SHARES: NexusShareTable = {
  slab: { formwork: 5, rebar: 45, concrete: 45, stripped: 5 },
  foundation: { formwork: 20, rebar: 35, concrete: 35, stripped: 10 },
  column: { formwork: 30, rebar: 30, concrete: 30, stripped: 10 },
  wall: { formwork: 30, rebar: 30, concrete: 30, stripped: 10 },
  beam: { formwork: 30, rebar: 35, concrete: 30, stripped: 5 },
  other: { formwork: 25, rebar: 35, concrete: 30, stripped: 10 },
  steel: { delivered: 10, erected: 70, bolted: 20 },
};

export interface Mark { stage: NexusStage; doneOn: string; partPct: number }

export function shareGroup(ifcType: string | null, stage: NexusStage): NexusShareGroup {
  if ((NEXUS_STEEL_STAGES as readonly string[]).includes(stage)) return 'steel';
  const t = (ifcType ?? '').toUpperCase();
  if (/SLAB|ROOF/.test(t)) return 'slab';
  if (/FOOTING|PILE/.test(t)) return 'foundation';
  if (t.includes('COLUMN')) return 'column';
  if (t.includes('WALL')) return 'wall';
  if (t.includes('BEAM')) return 'beam';
  return 'other';
}

/** The fraction (0 to 1) each mark adds to an element, never passing 1 in total. */
export function credits(ifcType: string | null, marks: Mark[], shares: NexusShareTable, onlyStage?: NexusStage | null): Array<{ doneOn: string; fraction: number }> {
  let total = 0;
  return [...marks]
    .filter((m) => !onlyStage || m.stage === onlyStage)
    .sort((a, b) => a.doneOn.localeCompare(b.doneOn))
    .map((m) => {
      // An item priced for one stage earns all of it when that stage is done.
      const share = onlyStage ? 100 : shares[shareGroup(ifcType, m.stage)][m.stage] ?? 0;
      const fraction = Math.min(1 - total, (share * m.partPct) / 10_000);
      total += fraction;
      return { doneOn: m.doneOn, fraction };
    });
}

export const earnedFraction = (ifcType: string | null, marks: Mark[], shares: NexusShareTable) =>
  credits(ifcType, marks, shares).reduce((n, c) => n + c.fraction, 0);
