// Tap elements, press a stage: the daily way of recording site progress. The buttons follow what was tapped.
import { useState } from 'react';
import type { NexusElementGroups, NexusStageActivity, NexusStageGroup, NexusStages } from '@engineeringos/types';
import { nexus } from '../../lib/api/nexus.api';
import { allMarked, STAGE_COLORS } from './stages';
import { Note, Section, Table, useNexusAction, useCanManageNexus } from './common';
import { Listbox } from '../../components/ui/Listbox';

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export default function StageMarker({ projectId, modelId, selected, data, groups, elements, onMarked }: {
  projectId: string; modelId: string; selected: string[]; data: NexusStages | undefined;
  groups: NexusStageGroup[]; elements: NexusElementGroups | undefined; onMarked: (guids: string[]) => void;
}) {
  const canManage = useCanManageNexus(projectId);
  const [doneOn, setDoneOn] = useState(localToday);
  const [part, setPart] = useState('100');
  const [other, setOther] = useState('');
  const partPct = Math.min(100, Math.max(1, Math.round(Number(part)) || 100));
  const marks = data?.marks ?? [];
  const pending = marks.filter((m) => !m.verified).length;
  const groupByGuid = new Map(elements?.elements);
  const rows = groups.map((group) => ({ group, guids: selected.filter((g) => groupByGuid.get(g) === group.key) })).filter((r) => r.guids.length);
  const offered = groups.filter((g) => elements && g.disciplines.includes(elements.discipline));
  // For an element the model names or types badly: any list of this discipline can be used instead.
  const override = offered.find((g) => g.key === other);
  const shown = override ? [{ group: override, guids: selected }] : rows;

  const mark = useNexusAction(projectId,
    (v: { guids: string[]; stage: string; groupKey: string; remove: boolean }) => nexus.markStage(projectId, { modelId, ...v, doneOn, partPct }),
    (r, v) => { onMarked(v.guids); setPart('100'); setOther(''); return r.removed && !r.marked ? `${r.removed} mark(s) undone.` : `${r.marked} element(s) marked.`; });
  const verify = useNexusAction(projectId, () => nexus.verifyStages(projectId, modelId),
    (r) => `${r.verified} released for payment.${r.leftForSomeoneElse ? ` ${r.leftForSomeoneElse} of your own need a second person.` : ''}`);
  const update = useNexusAction(projectId, (a: NexusStageActivity) => nexus.addProgress(projectId, {
    activityCode: a.code, asOf: localToday(), pct: a.pct,
    actualStart: a.startedOn ?? undefined, actualFinish: a.pct === 100 ? a.lastOn ?? undefined : undefined,
  }), () => 'Programme updated.');

  return (
    <Section title="Mark progress" actions={canManage && pending > 0 && (
      <button type="button" className="btn btn-secondary" disabled={verify.isPending} onClick={() => verify.mutate(undefined)}>Verify {pending} for payment</button>
    )}>
      <div className="space-y-4">
        <p className="text-sm text-ink-500">{selected.length ? `${selected.length} selected. Press what is done; press it again on the same elements to undo.` : 'Tap the finished elements in the model, then press what is done.'}</p>
        {shown.map(({ group, guids }) => (
          <div key={group.key} className="flex flex-wrap items-center gap-2">
            <span className="w-40 text-xs text-ink-500">{group.label} ({guids.length})</span>
            {group.stages.map((s, i) => {
              const on = allMarked(marks, guids, s.key, partPct);
              return (
                <button key={s.key} type="button" aria-pressed={on} disabled={mark.isPending || !canManage}
                  className="btn btn-secondary flex items-center gap-2 aria-pressed:ring-2" onClick={() => mark.mutate({ guids, stage: s.key, groupKey: group.key, remove: on })}>
                  <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLORS[i % STAGE_COLORS.length] }} />{s.label}
                </button>
              );
            })}
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">Done on<input type="date" required max={localToday()} className="field-input w-full sm:w-48" value={doneOn} onChange={(e) => setDoneOn(e.target.value || localToday())} /></label>
          <label className="text-xs">Part done %<input type="number" min={1} max={100} className="field-input w-24" value={part} onChange={(e) => setPart(e.target.value)} /></label>
          {selected.length > 0 && (
            <label className="text-xs">Wrong buttons?
              <Listbox aria-label="Wrong buttons?" className="field-input w-full sm:w-64" value={other} onChange={(e) => setOther(e.target.value)}>
                <option value="">Follow what is selected</option>
                {offered.map((g) => <option key={g.key} value={g.key}>Use: {g.label}</option>)}
              </Listbox>
            </label>
          )}
        </div>
        {!data?.activities.length ? <Note>Link elements to an activity to see its progress here.</Note> : (
          <Table head={['Activity', 'Started', 'Earned', '']}>
            {data.activities.map((a) => (
              <tr key={a.code}>
                <td>{a.code} · {a.name}</td><td>{a.marked} of {a.elements}</td><td>{a.pct}%</td>
                <td>{canManage && a.pct > 0 && <button type="button" className="underline" disabled={update.isPending} onClick={() => update.mutate(a)}>Update programme</button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </Section>
  );
}
