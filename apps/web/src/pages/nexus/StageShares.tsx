// The editable table of what each stage earns.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NEXUS_CONCRETE_STAGES, NEXUS_SHARE_GROUPS, NEXUS_STEEL_STAGES, type NexusShareGroup, type NexusShareTable, type NexusStage } from '@engineeringos/types';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { STAGE_LABELS } from './stages';
import { Note, Section, Table, useNexusAction } from './common';

const GROUP_LABELS: Record<NexusShareGroup, string> = {
  slab: 'Slabs and roofs', foundation: 'Foundations', column: 'Columns', wall: 'Walls', beam: 'Beams', other: 'Other concrete', steel: 'Steelwork',
};

function Row({ projectId, group, stages, saved }: { projectId: string; group: NexusShareGroup; stages: readonly NexusStage[]; saved: NexusShareTable[NexusShareGroup] }) {
  const [values, setValues] = useState(() => stages.map((s) => String(saved[s] ?? 0)));
  const total = values.reduce((n, v) => n + Number(v), 0);
  const changed = stages.some((s, i) => Number(values[i]) !== (saved[s] ?? 0));
  const save = useNexusAction(projectId, () => nexus.setStageShares(projectId, group, Object.fromEntries(stages.map((s, i) => [s, Number(values[i])]))), () => 'Shares saved.');
  return (
    <tr>
      <td>{GROUP_LABELS[group]}</td>
      {stages.map((s, i) => (
        <td key={s}><input type="number" min={0} max={100} step="any" aria-label={`${GROUP_LABELS[group]} ${STAGE_LABELS[s]} %`} className="field-input w-20"
          value={values[i]} onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))} /></td>
      ))}
      <td className={Math.abs(total - 100) > 0.001 ? 'text-warn' : ''}>{total}%</td>
      <td>{changed && <button type="button" className="btn btn-secondary" disabled={Math.abs(total - 100) > 0.001 || save.isPending} onClick={() => save.mutate(undefined)}>Save</button>}</td>
    </tr>
  );
}

export default function StageShares({ projectId }: { projectId: string }) {
  const shares = useQuery({ queryKey: nexusKeys.of(projectId, 'stage-shares'), queryFn: () => nexus.stageShares(projectId), retry: false });
  if (!shares.data) return null;
  const table = (groups: readonly NexusShareGroup[], stages: readonly NexusStage[]) => (
    <Table head={['Element', ...stages.map((s) => `${STAGE_LABELS[s]} %`), 'Total', '']}>
      {groups.map((g) => <Row key={g} projectId={projectId} group={g} stages={stages} saved={shares.data[g]} />)}
    </Table>
  );
  return (
    <Section title="Stage shares">
      <div className="space-y-4">
        <Note>What each stage marked on the model earns. These are starting figures: set them to the contract's payment breakdown. Each row must total 100%.</Note>
        {table(NEXUS_SHARE_GROUPS.filter((g) => g !== 'steel'), NEXUS_CONCRETE_STAGES)}
        {table(['steel'], NEXUS_STEEL_STAGES)}
      </div>
    </Section>
  );
}
