// Tap elements, press a stage: the daily way of recording site progress.
import { useState } from 'react';
import type { NexusStage, NexusStageActivity, NexusStages } from '@engineeringos/types';
import { nexus } from '../../lib/api/nexus.api';
import { allMarked, STAGE_COLORS, STAGE_LABELS, STAGE_ROWS } from './stages';
import { Note, Section, Table, useNexusAction } from './common';

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export default function StageMarker({ projectId, modelId, selected, data, onMarked }: {
  projectId: string; modelId: string; selected: string[]; data: NexusStages | undefined; onMarked: () => void;
}) {
  const [doneOn, setDoneOn] = useState(localToday);
  const [part, setPart] = useState('100');
  const partPct = Math.min(100, Math.max(1, Math.round(Number(part)) || 100));
  const marks = data?.marks ?? [];
  const pending = marks.filter((m) => !m.verified).length;

  const mark = useNexusAction(projectId,
    (v: { stage: NexusStage; remove: boolean }) => nexus.markStage(projectId, { modelId, guids: selected, stage: v.stage, doneOn, partPct, remove: v.remove }),
    (r) => { onMarked(); setPart('100'); return r.removed && !r.marked ? `${r.removed} mark(s) undone.` : `${r.marked} element(s) marked.`; });
  const verify = useNexusAction(projectId, () => nexus.verifyStages(projectId, modelId),
    (r) => `${r.verified} released for payment.${r.leftForSomeoneElse ? ` ${r.leftForSomeoneElse} of your own need a second person.` : ''}`);
  const update = useNexusAction(projectId, (a: NexusStageActivity) => nexus.addProgress(projectId, {
    activityCode: a.code, asOf: localToday(), pct: a.pct,
    actualStart: a.startedOn ?? undefined, actualFinish: a.pct === 100 ? a.lastOn ?? undefined : undefined,
  }), () => 'Programme updated.');

  return (
    <Section title="Mark progress" actions={pending > 0 && (
      <button type="button" className="btn btn-secondary" disabled={verify.isPending} onClick={() => verify.mutate(undefined)}>Verify {pending} for payment</button>
    )}>
      <div className="space-y-4">
        <p className="text-sm text-ink-500">{selected.length ? `${selected.length} selected. Press what is done; press it again on the same elements to undo.` : 'Tap the finished elements in the model, then press what is done.'}</p>
        {STAGE_ROWS.map(([label, stages]) => (
          <div key={label} className="flex flex-wrap items-center gap-2">
            <span className="w-28 text-xs text-ink-500">{label}</span>
            {stages.map((s) => {
              const on = allMarked(marks, selected, s, partPct);
              return (
                <button key={s} type="button" aria-pressed={on} disabled={!selected.length || mark.isPending}
                  className="btn btn-secondary flex items-center gap-2 aria-pressed:ring-2" onClick={() => mark.mutate({ stage: s, remove: on })}>
                  <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLORS[s] }} />{STAGE_LABELS[s]}
                </button>
              );
            })}
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">Done on<input type="date" required max={localToday()} className="field-input w-48" value={doneOn} onChange={(e) => setDoneOn(e.target.value || localToday())} /></label>
          <label className="text-xs">Part done %<input type="number" min={1} max={100} className="field-input w-24" value={part} onChange={(e) => setPart(e.target.value)} /></label>
        </div>
        {!data?.activities.length ? <Note>Link elements to an activity to see its progress here.</Note> : (
          <Table head={['Activity', 'Started', 'Earned', '']}>
            {data.activities.map((a) => (
              <tr key={a.code}>
                <td>{a.code} · {a.name}</td><td>{a.marked} of {a.elements}</td><td>{a.pct}%</td>
                <td>{a.pct > 0 && <button type="button" className="underline" disabled={update.isPending} onClick={() => update.mutate(a)}>Update programme</button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </Section>
  );
}
