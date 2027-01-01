import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NexusActivity } from '@engineeringos/types';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import GanttChart from './GanttChart';
import { FileButton, fmtDate, fmtNum, Note, Pager, Section, Table, useInput, useNexusAction, useCanManageNexus } from './common';
import { Blank } from './brand';
import { Listbox } from '../../components/ui/Listbox';

const PAGE = 100;
const FILTERS: Record<string, [string, (a: NexusActivity) => boolean]> = {
  all: ['All activities', () => true],
  critical: ['Critical', (a) => a.isCritical],
  near: ['Near critical', (a) => a.isNearCritical],
  open: ['Not finished', (a) => !a.actualFinish],
  milestones: ['Milestones', (a) => a.type.endsWith('milestone')],
  unlinked: ['No model elements', (a) => a.linkedElements === 0],
};
const ZOOM = [['Year', 1], ['Quarter', 4], ['Month', 12]] as const;

export default function PlanningTab({ projectId }: { projectId: string }) {
  const canManage = useCanManageNexus(projectId);
  const revisions = useQuery({ queryKey: nexusKeys.of(projectId, 'revisions'), queryFn: () => nexus.revisions(projectId) });
  const [chosen, setChosen] = useState('');
  const revisionId = chosen || revisions.data?.[0]?.id || '';
  const schedule = useQuery({ queryKey: nexusKeys.of(projectId, 'schedule', revisionId), queryFn: () => nexus.schedule(projectId, revisionId), enabled: !!revisionId });
  const [compareWith, setCompareWith] = useState('');
  const diff = useQuery({
    queryKey: nexusKeys.of(projectId, 'compare', compareWith, revisionId),
    queryFn: () => nexus.compare(projectId, compareWith, revisionId), enabled: !!compareWith && !!revisionId && compareWith !== revisionId,
  });
  const [filter, setFilter] = useState('all');
  const [wbs, setWbs] = useState('');
  const [zoom, setZoom] = useState(4);
  const [page, setPage] = useState(1);
  const search = useInput();
  const progressCode = useInput();
  const progressPct = useInput();
  const progressDate = useInput(new Date().toISOString().slice(0, 10));
  const progressStart = useInput();

  const importFile = useNexusAction(projectId, (f: File) => nexus.importSchedule(projectId, f),
    (r) => { setChosen(r.id); return `Revision ${r.revisionNo} imported: ${r.activities} activities.`; });
  const baseline = useNexusAction(projectId, (id: string) => nexus.approveBaseline(projectId, id), () => 'Baseline approved.');
  const progress = useNexusAction(projectId, () => {
    const pct = Number(progressPct.value);
    return nexus.addProgress(projectId, { activityCode: progressCode.value.trim(), asOf: progressDate.value, pct, ...(progressStart.value ? { actualStart: progressStart.value } : {}), ...(pct === 100 ? { actualFinish: progressDate.value } : {}) });
  }, () => 'Progress recorded.');

  const data = schedule.data;
  const rows = useMemo(() => {
    if (!data) return [];
    // A WBS filter includes everything below the chosen node.
    const inside = new Set(wbs ? [wbs] : []);
    for (let grew = !!wbs; grew;) {
      grew = false;
      for (const w of data.wbs) if (w.parentExtId && inside.has(w.parentExtId) && !inside.has(w.extId)) { inside.add(w.extId); grew = true; }
    }
    const term = search.value.trim().toLowerCase();
    return data.activities.filter((a) => FILTERS[filter][1](a) && (!wbs || inside.has(a.wbsExtId ?? '')) && (!term || `${a.code} ${a.name}`.toLowerCase().includes(term)));
  }, [data, filter, wbs, search.value]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * PAGE, current * PAGE);
  const revision = data?.revision;

  return (
    <div className="space-y-4">
      <Section title="Schedule revisions" actions={canManage && <FileButton label="Import XER or XML" accept=".xer,.xml" busy={importFile.isPending} onFile={(f) => importFile.mutate(f)} />}>
        {revisions.isError ? <Note>{apiErrorMessage(revisions.error)}</Note> : !revisions.data?.length ? <Blank>Import a Primavera P6 (.xer or .xml) or Microsoft Project (.xml) schedule. Each import is kept as a new revision.</Blank> : (
          <Table head={['Revision', 'Name', 'File', 'Status date', 'Forecast finish', 'Activities', 'Baseline', '']}>
            {revisions.data.map((r) => (
              <tr key={r.id} className={r.id === revisionId ? 'bg-blueprint/10' : ''}>
                <td><button type="button" className="font-semibold underline" onClick={() => { setChosen(r.id); setPage(1); }}>R{r.revisionNo}</button></td>
                <td>{r.name}</td><td>{r.fileName}</td><td>{fmtDate(r.dataDate)}</td><td>{fmtDate(r.projectFinish)}</td><td>{r.activityCount}</td>
                <td>{r.isBaseline ? <span className="text-ok">Approved {fmtDate(r.baselineApprovedAt)}</span> : '—'}</td>
                <td>{canManage && !r.isBaseline && (
                  <button type="button" className="btn btn-secondary" disabled={baseline.isPending}
                    onClick={async () => { if (await confirmDialog(`Approve revision ${r.revisionNo} as the baseline? An approval cannot be withdrawn.`)) baseline.mutate(r.id); }}>Approve as baseline</button>
                )}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {schedule.isError && <Note>{apiErrorMessage(schedule.error)}</Note>}
      {data && revision && (
        <>
          {(revision.warnings.length > 0 || data.criticalDifferences.length > 0 || data.orphanedLinkCodes.length > 0) && (
            <Section title="Review before relying on this revision">
              <ul className="list-decimal pl-6 text-sm space-y-2">
                {revision.warnings.map((w) => <li key={w}>{w}</li>)}
                {data.criticalDifferences.length > 0 && <li>{data.criticalDifferences.length} activities are critical here but not in the source file, or the reverse: {data.criticalDifferences.slice(0, 10).join(', ')}.</li>}
                {data.orphanedLinkCodes.length > 0 && <li>Model mappings point at Activity IDs that are not in this revision: {data.orphanedLinkCodes.slice(0, 10).join(', ')}.</li>}
              </ul>
            </Section>
          )}

          <Section title={`Activities in R${revision.revisionNo}`} actions={(
            <>
              <input aria-label="Search activities" placeholder="Search" className="field-input w-full sm:w-48" {...search.bind} />
              <Listbox aria-label="Filter activities" className="field-input w-full sm:w-48" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }}>
                {Object.entries(FILTERS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
              </Listbox>
              <Listbox aria-label="WBS" className="field-input w-full sm:w-64" value={wbs} onChange={(e) => { setWbs(e.target.value); setPage(1); }}>
                <option value="">Whole WBS</option>
                {data.wbs.map((w) => <option key={w.extId} value={w.extId}>{w.code} {w.name}</option>)}
              </Listbox>
              <Listbox aria-label="Timeline zoom" className="field-input w-full sm:w-32" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
                {ZOOM.map(([label, width]) => <option key={label} value={width}>{label}</option>)}
              </Listbox>
            </>
          )}>
            {rows.length === 0 ? <Note>No activities match.</Note> : <GanttChart activities={shown} relationships={data.relationships} dayWidth={zoom} dataDate={revision.dataDate} />}
            <Pager page={current} pages={pages} onPage={setPage} />
          </Section>

          <Section title="Activity register">
            <Table head={['Activity ID', 'Description', 'Original (d)', 'Remaining (d)', 'Start', 'Finish', 'Baseline finish', 'Total float (d)', 'Free float (d)', 'P6 float (d)', '%', 'Elements']}>
              {shown.map((a) => (
                <tr key={a.extId}>
                  <td className={a.isCritical ? 'font-semibold text-danger' : 'font-semibold'}>{a.code}</td>
                  <td>{a.name}</td><td>{fmtNum(a.originalDurationD, 1)}</td><td>{fmtNum(a.remainingDurationD, 1)}</td>
                  <td className="whitespace-nowrap">{fmtDate(a.actualStart ?? a.earlyStart)}{a.actualStart ? ' A' : ''}</td>
                  <td className="whitespace-nowrap">{fmtDate(a.actualFinish ?? a.earlyFinish)}{a.actualFinish ? ' A' : ''}</td>
                  <td className="whitespace-nowrap">{fmtDate(a.baselineFinish)}</td>
                  <td>{fmtNum(a.totalFloatD, 1)}</td><td>{fmtNum(a.freeFloatD, 1)}</td><td>{fmtNum(a.importedTotalFloatD, 1)}</td>
                  <td>{a.pct}</td><td>{a.linkedElements || '—'}</td>
                </tr>
              ))}
            </Table>
          </Section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Schedule health">
              <Table head={['Check', 'Found', '%', 'Limit', 'Result']}>
                {data.health.map((h) => (
                  <tr key={h.key}>
                    <td>{h.label}{!h.passed && <div className="text-xs text-ink-500">{h.examples.join(', ')}</div>}</td>
                    <td>{h.count}</td><td>{h.percent}</td><td>{h.limit}%</td><td className={h.passed ? 'text-ok' : 'text-warn'}>{h.passed ? 'Pass' : 'Review'}</td>
                  </tr>
                ))}
              </Table>
            </Section>
            <div className="space-y-4 min-w-0">
              {canManage && (
                <Section title="Record progress">
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); progress.mutate(undefined); }}>
                    <label className="text-xs">Activity ID<input required className="field-input w-full sm:w-32" {...progressCode.bind} /></label>
                    <label className="text-xs">Complete %<input required type="number" min={0} max={100} className="field-input w-full sm:w-32" {...progressPct.bind} /></label>
                    <label className="text-xs">Actual start (optional)<input type="date" className="field-input w-full sm:w-48" {...progressStart.bind} /></label>
                    <label className="text-xs">As of<input required type="date" className="field-input w-full sm:w-48" {...progressDate.bind} /></label>
                    <button type="submit" className="btn btn-secondary" disabled={progress.isPending}>Record</button>
                  </form>
                </Section>
              )}
              <Section title="Compare revisions" actions={(
                <Listbox aria-label="Compare with revision" className="field-input w-full sm:w-48" value={compareWith} onChange={(e) => setCompareWith(e.target.value)}>
                  <option value="">Compare R{revision.revisionNo} with…</option>
                  {revisions.data?.filter((r) => r.id !== revisionId).map((r) => <option key={r.id} value={r.id}>R{r.revisionNo} {r.name}</option>)}
                </Listbox>
              )}>
                {diff.data && compareWith !== revisionId ? (
                  <div className="space-y-2">
                    <Note>{diff.data.added.length} added, {diff.data.removed.length} removed, {diff.data.changed.length} changed.</Note>
                    <Table head={['Activity ID', 'Change', 'Finish was', 'Finish now']}>
                      {diff.data.added.slice(0, 50).map((c) => <tr key={c}><td>{c}</td><td>Added</td><td>—</td><td>—</td></tr>)}
                      {diff.data.removed.slice(0, 50).map((c) => <tr key={c}><td>{c}</td><td>Removed</td><td>—</td><td>—</td></tr>)}
                      {diff.data.changed.slice(0, 100).map((c) => <tr key={c.code}><td>{c.code}</td><td>{c.fields.join(', ')}</td><td>{fmtDate(c.finishFrom)}</td><td>{fmtDate(c.finishTo)}</td></tr>)}
                    </Table>
                  </div>
                ) : <Note>Choose an earlier revision to see what changed.</Note>}
              </Section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
