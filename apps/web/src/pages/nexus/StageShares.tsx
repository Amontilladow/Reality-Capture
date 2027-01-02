// The editable stage lists: what each trade's stages are called and what each earns.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NEXUS_DISCIPLINES, type NexusDiscipline, type NexusStageGroup } from '@engineeringos/types';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { DISCIPLINE_LABELS, Note, Section, useNexusAction, useCanManageNexus } from './common';
import { Listbox } from '../../components/ui/Listbox';

function List({ projectId, group }: { projectId: string; group: NexusStageGroup }) {
  const canManage = useCanManageNexus(projectId);
  const [rows, setRows] = useState(() => group.stages.map((s) => ({ key: s.key as string | undefined, label: s.label, share: String(s.share) })));
  const total = rows.reduce((n, r) => n + Number(r.share), 0);
  const valid = Math.abs(total - 100) <= 0.001 && rows.every((r) => r.label.trim());
  const changed = rows.length !== group.stages.length || rows.some((r, i) => r.label !== group.stages[i].label || Number(r.share) !== group.stages[i].share);
  const save = useNexusAction(projectId, () => nexus.setStageGroup(projectId, group.key, rows.map((r) => ({ key: r.key, label: r.label.trim(), share: Number(r.share) }))), () => 'Stages saved.');
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div role="group" aria-label={group.label} className="space-y-2">
      <p className="text-sm font-semibold">{group.label} <span className={valid ? 'text-ink-500' : 'text-warn'}>{total}%</span></p>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <input aria-label={`${group.label} stage ${i + 1} name`} maxLength={40} className="field-input w-full sm:w-48" value={r.label} onChange={(e) => set(i, { label: e.target.value })} />
          <input type="number" min={0} max={100} step="any" aria-label={`${group.label} ${r.label} %`} className="field-input w-24" value={r.share} onChange={(e) => set(i, { share: e.target.value })} />
          {rows.length > 1 && <button type="button" className="text-xs underline text-ink-500" onClick={() => setRows((all) => all.filter((_, j) => j !== i))}>Remove</button>}
        </div>
      ))}
      <div className="flex gap-2">
        {rows.length < 8 && <button type="button" className="text-xs underline" onClick={() => setRows((all) => [...all, { key: undefined, label: '', share: '0' }])}>Add stage</button>}
        {canManage && changed && <button type="button" className="btn btn-secondary" disabled={!valid || save.isPending} onClick={() => save.mutate(undefined)}>Save</button>}
      </div>
    </div>
  );
}

export default function StageShares({ projectId }: { projectId: string }) {
  const groups = useQuery({ queryKey: nexusKeys.of(projectId, 'stage-shares'), queryFn: () => nexus.stageGroups(projectId), retry: false });
  const [discipline, setDiscipline] = useState<NexusDiscipline>('structural');
  if (!groups.data) return null;
  return (
    <Section title="Stages and shares" actions={(
      <Listbox aria-label="Discipline" className="field-input w-full sm:w-48" value={discipline} onChange={(e) => setDiscipline(e.target.value as NexusDiscipline)}>
        {NEXUS_DISCIPLINES.map((d) => <option key={d} value={d}>{DISCIPLINE_LABELS[d]}</option>)}
      </Listbox>
    )}>
      <div className="space-y-4">
        <Note>What each stage marked on the model earns. These are starting figures: set them to the contract's payment breakdown. Each list must total 100%.</Note>
        <div className="grid gap-4 md:grid-cols-2">
          {groups.data.filter((g) => g.disciplines.includes(discipline)).map((g) => <List key={`${g.key}|${JSON.stringify(g.stages)}`} projectId={projectId} group={g} />)}
        </div>
      </div>
    </Section>
  );
}
