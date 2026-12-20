import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StatusBadge } from '../ui/Badge';
import type { StatusTone } from '../../lib/status-tone';
import { apiErrorMessage } from '../../lib/api/client';
import {
  CAD_JOB_OPEN_STATUSES, getCadJob, listCadJobs, sendToCadWorkstation, type CadJob, type CadJobStatus,
} from '../../lib/api/cad-agents.api';

// DWG and official ADM QC for one GIS preparation run, as one continuous step of the GIS workflow.
// The engineer sees the status, the result and the downloads; which workstation ran it is shown for the
// record, but nothing here asks them to understand how jobs are scheduled. The official .err is the record:
// the table below is a parsed copy of it.
const TONE: Record<CadJobStatus, StatusTone> = {
  WAITING: 'neutral', CLAIMED: 'neutral', CONVERTING: 'progress', RUNNING_QC: 'progress', UPLOADING: 'progress',
  COMPLETED: 'success', REVIEW_REQUIRED: 'warning', FAILED: 'critical', CANCELLED: 'neutral',
};
const isOpen = (s: CadJobStatus) => (CAD_JOB_OPEN_STATUSES as readonly string[]).includes(s);

export function CadQcPanel({ projectId, gisJobId, gisFinished, hasPreparedDxf }: {
  projectId: string; gisJobId: string; gisFinished: boolean; hasPreparedDxf: boolean;
}) {
  const queryClient = useQueryClient();
  const jobs = useQuery({
    queryKey: ['cad-jobs', projectId, gisJobId],
    queryFn: () => listCadJobs(projectId, gisJobId),
    enabled: gisFinished,
    refetchInterval: (q) => (q.state.data?.some(j => isOpen(j.status)) ? 5000 : false),
    retry: false,
  });
  const send = useMutation({
    mutationFn: () => sendToCadWorkstation(projectId, gisJobId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['cad-jobs', projectId, gisJobId] }),
  });

  if (!gisFinished || !hasPreparedDxf) return null;
  const list = jobs.data ?? [];
  const anyOpen = list.some(j => isOpen(j.status));

  return (
    <section className="space-y-2 border-t border-base-700/60 pt-4" aria-label="DWG and official ADM QC">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-display text-sm font-bold text-ink-100">DWG and official ADM QC</div>
          <div className="text-xs text-ink-500">AutoCAD 2018 DWG and the official DRM QC report, produced on an approved CAD workstation.</div>
        </div>
        {!anyOpen && (
          <button className="btn-secondary !px-4 !py-2" disabled={send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? 'Sending…' : list.length ? 'Run again' : 'Create DWG and run official QC'}
          </button>
        )}
      </div>
      {send.isError && <p className="text-xs text-danger">{apiErrorMessage(send.error)}</p>}
      {jobs.isError && <p className="text-xs text-danger">{apiErrorMessage(jobs.error)}</p>}
      {jobs.isLoading && <p className="text-xs text-ink-500">Loading…</p>}
      {!jobs.isLoading && list.length === 0 && !jobs.isError && (
        <p className="text-xs text-ink-500">Not run yet for this preparation run.</p>
      )}
      <ul className="divide-y divide-base-700/60">
        {list.map(j => <CadJobRow key={j.id} projectId={projectId} gisJobId={gisJobId} job={j} />)}
      </ul>
    </section>
  );
}

function CadJobRow({ projectId, gisJobId, job }: { projectId: string; gisJobId: string; job: CadJob }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: ['cad-job', job.id, job.status],
    queryFn: () => getCadJob(projectId, gisJobId, job.id),
    enabled: open,
  });
  const full = detail.data ?? job;
  const dwg = full.outputs.find(o => o.kind === 'dwg');
  const err = full.outputs.find(o => o.kind === 'err');
  const logs = full.outputs.filter(o => o.kind === 'log');

  return (
    <li className="py-2">
      <button className="w-full text-left flex flex-wrap items-center gap-2" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <StatusBadge tone={TONE[job.status]} label={job.statusLabel} dot />
        <span className="text-sm text-ink-100 truncate max-w-full">{job.sourceFilename}</span>
        <span className="ml-auto text-xs text-ink-500">
          {job.qcErrorCount !== undefined ? `${job.qcErrorCount} official QC error${job.qcErrorCount === 1 ? '' : 's'}` : ''}
          {job.status === 'REVIEW_REQUIRED' && job.qcReportParsed === false ? 'QC report needs reading' : ''}
        </span>
      </button>
      {job.errorMessage && <p className="text-xs text-danger mt-2">{job.errorMessage}</p>}
      {open && (
        <div className="mt-2 space-y-2 text-xs">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Fact label="Workstation" value={full.agentName ?? (isOpen(full.status) ? 'Waiting' : '-')} />
            <Fact label="AutoCAD" value={full.autocadVersion ?? '-'} />
            <Fact label="Started" value={time(full.startedAt)} />
            <Fact label="Finished" value={time(full.finishedAt)} />
            <Fact label="DWG format" value={full.dwgVersion ?? '-'} />
            <Fact label="Attempt" value={`${full.attempt} of ${full.maxAttempts}`} />
            <Fact label="QC errors" value={full.qcErrorCount?.toString() ?? '-'} />
            <Fact label="QC warnings" value={full.qcWarningCount?.toString() ?? 'not reported'} />
          </dl>
          {full.outputs.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {full.packageUrl && <a className="btn-secondary !px-4 !py-2" href={full.packageUrl}>Download package (.zip)</a>}
              {dwg?.url && <a className="btn-ghost !px-4 !py-2" href={dwg.url}>DWG</a>}
              {err?.url && <a className="btn-ghost !px-4 !py-2" href={err.url}>Official .err</a>}
              {logs.map(l => l.url && <a key={l.name} className="btn-ghost !px-4 !py-2" href={l.url}>{l.name}</a>)}
            </div>
          )}
          {(full.qcRows ?? []).length > 0 && (
            <table className="w-full">
              <caption className="text-left text-ink-300 pb-2">Official QC errors (parsed from the .err)</caption>
              <tbody>
                {full.qcRows!.map(r => (
                  <tr key={`${r.sno}-${r.layer}`} className="border-b border-base-700/60 last:border-0 align-top">
                    <td className="py-2 pr-2 text-ink-500">{r.category}</td>
                    <td className="py-2 pr-2 text-ink-100">{r.description}</td>
                    <td className="py-2 pr-2 text-ink-300">{r.count}</td>
                    <td className="py-2 text-ink-500">{r.layer}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(detail.data?.events ?? []).length > 0 && (
            <details>
              <summary className="cursor-pointer text-ink-300">Processing history</summary>
              <ol className="mt-2 space-y-2">
                {detail.data!.events!.map(e => (
                  <li key={e.id} className="text-ink-500">
                    <span className="text-ink-300">{time(e.createdAt)}</span> {historyLabel(e.eventType, e.toStatus)}
                    {e.agentName ? ` · ${e.agentName}` : ''}{e.attempt ? ` · attempt ${e.attempt}` : ''}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-ink-500">{label}</dt>
      <dd className="text-ink-100">{value}</dd>
    </div>
  );
}

function time(iso?: string): string {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '-';
}

const HISTORY: Record<string, string> = {
  CREATED: 'Queued for a CAD workstation', CLAIMED: 'Picked up by a CAD workstation', STATUS: 'Moved on',
  COMPLETED: 'QC completed', REVIEW_REQUIRED: 'QC finished, engineering review needed', LEASE_EXPIRED: 'Workstation stopped responding',
  TIMEOUT: 'Took too long', RETRIED: 'Sent again', CANCELLED: 'Cancelled', REQUEUED_AGENT_REVOKED: 'Workstation removed; queued again',
};

export function historyLabel(eventType: string, toStatus?: string): string {
  if (eventType === 'STATUS' && toStatus) {
    return ({ CONVERTING: 'Converting to DWG', RUNNING_QC: 'Running official ADM QC', UPLOADING: 'Uploading results' } as Record<string, string>)[toStatus] ?? toStatus;
  }
  if (eventType.startsWith('FAILED_')) return `Problem: ${eventType.slice(7).toLowerCase().replace(/_/g, ' ')}${toStatus === 'WAITING' ? ' (will retry)' : ''}`;
  return HISTORY[eventType] ?? eventType.toLowerCase().replace(/_/g, ' ');
}
