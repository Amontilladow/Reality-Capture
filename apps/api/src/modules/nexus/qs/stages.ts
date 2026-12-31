// Stage credit: each stage marked on an element earns its share at once, so reinforcement alone already counts.
import type { NexusDiscipline, NexusStageDef, NexusStageGroup } from '@engineeringos/types';

const group = (key: string, label: string, disciplines: NexusDiscipline[], stages: Array<[string, string, number]>): NexusStageGroup =>
  ({ key, label, disciplines, stages: stages.map(([k, l, share]) => ({ key: k, label: l, share })) });
const concrete = (key: string, label: string, [f, r, c, s]: number[]) =>
  group(key, label, ['structural'], [['formwork', 'Formwork', f], ['rebar', 'Rebar', r], ['concrete', 'Concrete', c], ['stripped', 'Stripped', s]]);
const FITOUT: NexusDiscipline[] = ['architectural', 'interior'];

/**
 * Starting stage lists, to be confirmed against the contract. Slabs, foundations, ducts and cables follow
 * published rules-of-credit examples; every other figure is a placeholder with no source.
 */
export const DEFAULT_GROUPS: NexusStageGroup[] = [
  concrete('slab', 'Slabs and roofs', [5, 45, 45, 5]),
  concrete('foundation', 'Foundations', [20, 35, 35, 10]),
  concrete('column', 'Columns', [30, 30, 30, 10]),
  concrete('wall', 'Concrete walls', [30, 30, 30, 10]),
  concrete('beam', 'Beams', [30, 35, 30, 5]),
  concrete('other', 'Other concrete', [25, 35, 30, 10]),
  group('steel', 'Steelwork', ['structural'], [['delivered', 'Delivered', 10], ['erected', 'Erected', 70], ['bolted', 'Bolted', 20]]),
  group('blockwork', 'Block walls and partitions', FITOUT, [['built', 'Built', 70], ['plastered', 'Plastered', 30]]),
  group('openings', 'Doors and windows', FITOUT, [['frame', 'Frame', 30], ['fitted', 'Fitted', 50], ['hardware', 'Hardware', 20]]),
  group('tiling', 'Tiling', FITOUT, [['laid', 'Laid', 80], ['grouted', 'Grouted', 20]]),
  group('ceiling', 'Ceilings', FITOUT, [['framing', 'Framing', 40], ['boards', 'Boards', 40], ['finished', 'Finished', 20]]),
  group('paint', 'Paint', FITOUT, [['primer', 'Primer', 30], ['first_coat', 'First coat', 35], ['final_coat', 'Final coat', 35]]),
  group('joinery', 'Joinery and furniture', FITOUT, [['delivered', 'Delivered', 40], ['installed', 'Installed', 50], ['snags', 'Snags cleared', 10]]),
  group('general', 'Other fit-out', FITOUT, [['installed', 'Installed', 90], ['snags', 'Snags cleared', 10]]),
  group('duct', 'Ducts', ['mep'], [['installed', 'Installed', 60], ['insulated', 'Insulated', 20], ['tested', 'Tested', 20]]),
  group('pipe', 'Pipes', ['mep'], [['installed', 'Installed', 50], ['jointed', 'Jointed', 30], ['tested', 'Pressure tested', 20]]),
  group('cable', 'Cables and trays', ['mep'], [['pulled', 'Installed', 40], ['terminated', 'Terminated', 40], ['tested', 'Tested', 20]]),
  group('equipment', 'Equipment and fittings', ['mep'], [['delivered', 'Delivered', 30], ['installed', 'Installed', 50], ['tested', 'Tested', 20]]),
];

export interface Mark { stage: string; groupKey: string | null; doneOn: string; partPct: number }
export interface Classified { ifcType: string | null; name: string | null }

/** The stage list an element is offered, from its model's discipline, its IFC type and its name. */
export function classify(discipline: NexusDiscipline, { ifcType, name }: Classified): string {
  const t = (ifcType ?? '').toUpperCase();
  const n = (name ?? '').toLowerCase();
  if (discipline === 'mep') {
    if (/DUCT/.test(t)) return 'duct';
    if (/PIPE/.test(t)) return 'pipe';
    if (/CABLE/.test(t)) return 'cable';
    // Older exports call every run a flow segment or fitting; the name says which.
    if (/FLOW(SEGMENT|FITTING)/.test(t)) {
      if (/duct/.test(n)) return 'duct';
      if (/pipe/.test(n)) return 'pipe';
      if (/cable|tray|conduit|wire/.test(n)) return 'cable';
    }
    return 'equipment';
  }
  if (discipline !== 'structural') {
    if (/DOOR|WINDOW/.test(t)) return 'openings';
    if (/FURNI/.test(t)) return 'joinery';
    // Finishes are often exported as thin walls or slabs, so the name is read before the type.
    if (/paint/.test(n)) return 'paint';
    if (/ceil|gypsum/.test(n)) return 'ceiling';
    if (/\btil(e|es|ed|ing)\b/.test(n)) return 'tiling';
    return t.includes('WALL') ? 'blockwork' : 'general';
  }
  if (/MEMBER|PLATE/.test(t) || /\bsteel\b/.test(n)) return 'steel';
  if (/SLAB|ROOF/.test(t)) return 'slab';
  if (/FOOTING|PILE/.test(t)) return 'foundation';
  if (t.includes('COLUMN')) return 'column';
  if (t.includes('WALL')) return 'wall';
  if (t.includes('BEAM')) return 'beam';
  return 'other';
}

/** A mark's stage list. Marks made before lists were recorded are concrete or steel. */
export const groupOf = (mark: Pick<Mark, 'stage' | 'groupKey'>, element: Classified) =>
  mark.groupKey ?? (['delivered', 'erected', 'bolted'].includes(mark.stage) ? 'steel' : classify('structural', element));

/** Project overrides on top of the starting lists. Rows saved as {stage: share} keep their labels. */
export function withOverrides(rows: Array<{ groupKey: string; shares: NexusStageDef[] | Record<string, number> }>): NexusStageGroup[] {
  const saved = new Map(rows.map((r) => [r.groupKey, r.shares]));
  return DEFAULT_GROUPS.map((g) => {
    const s = saved.get(g.key);
    if (!s) return g;
    return { ...g, stages: Array.isArray(s) ? s : g.stages.map((d) => ({ ...d, share: s[d.key] ?? d.share })) };
  });
}

/** The fraction (0 to 1) each mark adds to an element, never passing 1 in total. */
export function credits(element: Classified, marks: Mark[], groups: NexusStageGroup[], onlyStage?: string | null): Array<{ doneOn: string; fraction: number }> {
  let total = 0;
  return [...marks]
    .filter((m) => !onlyStage || m.stage === onlyStage)
    .sort((a, b) => a.doneOn.localeCompare(b.doneOn))
    .map((m) => {
      const key = groupOf(m, element);
      // An item priced for one stage earns all of it when that stage is done.
      const share = onlyStage ? 100 : groups.find((g) => g.key === key)?.stages.find((s) => s.key === m.stage)?.share ?? 0;
      const fraction = Math.min(1 - total, (share * m.partPct) / 10_000);
      total += fraction;
      return { doneOn: m.doneOn, fraction };
    });
}

export const earnedFraction = (element: Classified, marks: Mark[], groups: NexusStageGroup[]) =>
  credits(element, marks, groups).reduce((n, c) => n + c.fraction, 0);
