// Stage marks on model elements: colours and which colour an element shows. Pure functions.
import type { NexusStageGroup, NexusStageMark } from '@engineeringos/types';

/** A stage's colour is its place in its list, so every trade reads the same way from first to last. */
export const STAGE_COLORS = ['#a16207', '#ea580c', '#1f9d63', '#0f766e', '#c084fc', '#db2777', '#0ea5e9', '#84cc16'];

export const stagePosition = (groups: NexusStageGroup[], mark: { stage: string; groupKey: string }) =>
  groups.find((g) => g.key === mark.groupKey)?.stages.findIndex((s) => s.key === mark.stage) ?? -1;

/** The furthest stage each element had reached by `date` (all of them when no date is given), by stage name. */
export function stageColoring(marks: NexusStageMark[], groups: NexusStageGroup[], date?: string) {
  const reached = new Map<string, { at: number; label: string }>();
  for (const m of marks) {
    if (date && m.doneOn > date) continue;
    const at = stagePosition(groups, m);
    if (at >= 0 && at >= (reached.get(m.ifcGuid)?.at ?? 0)) {
      reached.set(m.ifcGuid, { at, label: groups.find((g) => g.key === m.groupKey)!.stages[at].label });
    }
  }
  const out = new Map<string, { label: string; color: string; guids: string[] }>();
  for (const [guid, { at, label }] of reached) {
    const key = `${at}|${label}`;
    (out.get(key) ?? out.set(key, { label, color: STAGE_COLORS[at % STAGE_COLORS.length], guids: [] }).get(key)!).guids.push(guid);
  }
  return [...out.values()];
}

/** Pressing a stage undoes it when every one of these elements already has it to the same extent. */
export const allMarked = (marks: NexusStageMark[], guids: string[], stage: string, partPct: number) => {
  const have = new Set(marks.filter((m) => m.stage === stage && m.partPct === partPct).map((m) => m.ifcGuid));
  return guids.length > 0 && guids.every((g) => have.has(g));
};
