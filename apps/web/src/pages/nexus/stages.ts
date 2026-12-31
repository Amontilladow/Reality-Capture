// Stage marks on model elements: labels, colours and which colour an element shows. Pure functions.
import { NEXUS_CONCRETE_STAGES, NEXUS_STEEL_STAGES, type NexusStage, type NexusStageMark } from '@engineeringos/types';

export const STAGE_LABELS: Record<NexusStage, string> = {
  formwork: 'Formwork', rebar: 'Rebar', concrete: 'Concrete', stripped: 'Stripped',
  delivered: 'Delivered', erected: 'Erected', bolted: 'Bolted',
};
export const STAGE_COLORS: Record<NexusStage, string> = {
  formwork: '#a16207', rebar: '#ea580c', concrete: '#1f9d63', stripped: '#0f766e',
  delivered: '#c084fc', erected: '#db2777', bolted: '#15803d',
};
export const STAGE_ROWS = [['Concrete work', NEXUS_CONCRETE_STAGES], ['Steelwork', NEXUS_STEEL_STAGES]] as const;

const rank = (s: NexusStage) => {
  const i = (NEXUS_CONCRETE_STAGES as readonly string[]).indexOf(s);
  return i >= 0 ? i : (NEXUS_STEEL_STAGES as readonly string[]).indexOf(s);
};

/** The furthest stage each element had reached by `date` (all of them when no date is given). */
export function stageGroups(marks: NexusStageMark[], date?: string) {
  const reached = new Map<string, NexusStage>();
  for (const m of marks) {
    if (date && m.doneOn > date) continue;
    const current = reached.get(m.ifcGuid);
    if (!current || rank(m.stage) > rank(current)) reached.set(m.ifcGuid, m.stage);
  }
  return (Object.keys(STAGE_COLORS) as NexusStage[]).map((stage) => ({
    stage, color: STAGE_COLORS[stage], guids: [...reached].filter(([, s]) => s === stage).map(([g]) => g),
  }));
}

/** Pressing a stage undoes it when every selected element already has it to the same extent. */
export const allMarked = (marks: NexusStageMark[], selected: string[], stage: NexusStage, partPct: number) => {
  const have = new Set(marks.filter((m) => m.stage === stage && m.partPct === partPct).map((m) => m.ifcGuid));
  return selected.length > 0 && selected.every((g) => have.has(g));
};
