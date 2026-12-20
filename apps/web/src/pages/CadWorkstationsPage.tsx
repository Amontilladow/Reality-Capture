import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { StatusBadge } from '../components/ui/Badge';
import type { StatusTone } from '../lib/status-tone';
import { apiErrorMessage } from '../lib/api/client';
import { confirmDialog } from '../store/confirm.store';
import {
  cancelCadJob, createEnrollmentCode, listCadAgents, listCadQueue, retryCadJob, revokeCadAgent, updateCadAgent,
  type CadAgent, type CadAgentPolicy, type CadEnrollmentCode, type CadJob, type CadJobStatus,
} from '../lib/api/cad-agents.api';

// CAD workstation administration: who can run the automated DWG conversion and official ADM QC, whether each
// workstation is online, what it is doing, the job queue, failed jobs, and revocation. Register rows, one
// primary action, figures as a strip (docs: m4os-test/design-standard.md).
// Rolling pre-release published by the "CAD Agent (Windows)" workflow on every change to the agent on main.
const CAD_AGENT_INSTALLER_URL = 'https://github.com/Amontilladow/Reality-Capture/releases/download/cad-agent-latest/M4OS-CadAgent-Setup.exe';

const JOB_TONE: Record<CadJobStatus, StatusTone> = {
  WAITING: 'neutral', CLAIMED: 'neutral', CONVERTING: 'progress', RUNNING_QC: 'progress', UPLOADING: 'progress',
  COMPLETED: 'success', REVIEW_REQUIRED: 'warning', FAILED: 'critical', CANCELLED: 'neutral',
};

function agentState(a: CadAgent): { tone: StatusTone; label: string } {
  if (a.revokedAt) return { tone: 'neutral', label: 'Revoked' };
  if (!a.enabled) return { tone: 'neutral', label: 'Disabled' };
  if (!a.online) return { tone: 'danger', label: 'Offline' };
  if (a.availability === 'BUSY') return { tone: 'progress', label: 'Running a job' };
  if (a.availability === 'AVAILABLE') return { tone: 'success', label: 'Online' };
  if (a.availability === 'UNHEALTHY') return { tone: 'critical', label: 'Needs attention' };
  return { tone: 'warning', label: 'Online, not taking jobs' };
}

const REASON: Record<string, string> = {
  OUTSIDE_HOURS: 'Outside working hours', LOW_MEMORY: 'Low free memory', HIGH_CPU: 'Computer busy', AUTOCAD_NOT_FOUND: 'AutoCAD Core Console not found',
  QC_TOOL_MISSING: 'Official QC tool missing', QC_TOOL_HASH_MISMATCH: 'QC tool is not the approved file', PAUSED_LOCALLY: 'Paused on the workstation',
  RUNNING_JOB: 'Running a job', OK: 'Ready',
};

export default function CadWorkstationsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'queue' | 'failed' | 'recent'>('queue');
  const [code, setCode] = useState<CadEnrollmentCode | null>(null);
  const [label, setLabel] = useState('');
  const agents = useQuery({ queryKey: ['cad-agents'], queryFn: listCadAgents, refetchInterval: 15_000 });
  const queue = useQuery({ queryKey: ['cad-queue', view], queryFn: () => listCadQueue(view), refetchInterval: 15_000 });
  const refresh = () => { queryClient.invalidateQueries({ queryKey: ['cad-agents'] }); queryClient.invalidateQueries({ queryKey: ['cad-queue'] }); };

  const newCode = useMutation({ mutationFn: () => createEnrollmentCode(label.trim() || undefined), onSuccess: (c) => { setCode(c); setLabel(''); } });
  const revoke = useMutation({ mutationFn: (a: CadAgent) => revokeCadAgent(a.id, 'Revoked from CAD workstations page'), onSuccess: refresh });
  const toggle = useMutation({ mutationFn: (a: CadAgent) => updateCadAgent(a.id, { enabled: !a.enabled }), onSuccess: refresh });
  const retry = useMutation({ mutationFn: (j: CadJob) => retryCadJob(j.id), onSuccess: refresh });
  const cancel = useMutation({ mutationFn: (j: CadJob) => cancelCadJob(j.id), onSuccess: refresh });

  const list = agents.data ?? [];
  const live = list.filter(a => !a.revokedAt);
  const figures = [
    { label: 'Workstations', value: live.length },
    { label: 'Online', value: live.filter(a => a.online).length },
    { label: 'Running', value: live.filter(a => a.online && a.availability === 'BUSY').length },
    { label: 'In queue', value: view === 'queue' ? (queue.data?.length ?? 0) : '-' },
  ];
  const actionError = [newCode, revoke, toggle, retry, cancel].find(m => m.isError)?.error;

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'GIS preparation', to: `/projects/${projectId}/gis-prep` }, { label: 'CAD workstations' }]}
        title="CAD workstations"
        subtitle="Approved company workstations that create the DWG and run the official ADM QC automatically."
      />
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex gap-2 overflow-x-auto">
          {figures.map(f => (
            <div key={f.label} className="panel px-4 py-2 min-w-32">
              <div className="text-xs text-ink-500">{f.label}</div>
              <div className="text-xl text-ink-100">{f.value}</div>
            </div>
          ))}
        </div>

        <section className="panel p-4 space-y-2" aria-label="Add a workstation">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-display text-sm font-bold text-ink-100 mr-auto">Add a workstation</div>
            <a className="btn-secondary !px-4 !py-2" href={CAD_AGENT_INSTALLER_URL} rel="noopener noreferrer">Download installer (Windows)</a>
          </div>
          <ol className="list-decimal pl-4 text-xs text-ink-300 space-y-2">
            <li>Use a company Windows computer with its own commercial AutoCAD 2018 or later, and copy the official
              QC tool to it (for example C:\M4OS\QC\DRM_CPDQC_V2.3.fas). Nothing else needs installing.</li>
            <li>Create an enrollment code below. It works once and expires after 24 hours.</li>
            <li>On that computer, signed in as the employee who uses it, download the installer and run it. No administrator
              rights are needed. If Windows shows &quot;Windows protected your PC&quot;, choose More info, then Run anyway.</li>
            <li>Accept the agreement, enter the code, and choose the QC tool file. The computer then shows below as Online.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <input className="field-input text-sm !py-2 w-64 max-w-full" placeholder="Label (e.g. Moe's workstation)" value={label} onChange={e => setLabel(e.target.value)} />
            <button className="btn-primary" disabled={newCode.isPending} onClick={() => newCode.mutate()}>{newCode.isPending ? 'Creating…' : 'Create enrollment code'}</button>
          </div>
          {code?.code && (
            <div className="space-y-2 text-xs">
              <div className="text-ink-300">Enrollment code, expires {new Date(code.expiresAt).toLocaleString()}. It is shown only once:</div>
              <div className="font-mono text-lg text-ink-100 select-all">{code.code}</div>
              <details>
                <summary className="cursor-pointer text-ink-500">For IT: silent install from PowerShell</summary>
                <pre className="font-mono text-ink-100 whitespace-pre-wrap break-all panel p-2 mt-2 select-all">{`.\\M4OS-CadAgent-Setup.exe /VERYSILENT /SUPPRESSMSGBOXES /CODE=${code.code} "/QCTOOL=C:\\M4OS\\QC\\DRM_CPDQC_V2.3.fas"`}</pre>
              </details>
            </div>
          )}
        </section>

        {actionError && <p className="text-xs text-danger">{apiErrorMessage(actionError)}</p>}

        <section aria-label="Workstations" className="panel">
          <div className="px-4 py-2 text-sm font-medium text-ink-100 border-b border-base-700/60">Workstations</div>
          {agents.isLoading && <p className="p-4 text-xs text-ink-500">Loading…</p>}
          {agents.isError && <p className="p-4 text-xs text-danger">{apiErrorMessage(agents.error)}</p>}
          {!agents.isLoading && list.length === 0 && <p className="p-4 text-xs text-ink-500">No workstation enrolled yet.</p>}
          <ul className="divide-y divide-base-700/60">
            {list.map(a => <AgentRow key={a.id} agent={a}
              onToggle={() => toggle.mutate(a)}
              onRevoke={async () => { if (await confirmDialog(`Revoke ${a.name}? It stops at once and can never use its current device token again. A job it is running goes back to the queue.`)) revoke.mutate(a); }}
              onSaved={refresh} />)}
          </ul>
        </section>

        <section aria-label="Jobs" className="panel">
          <div className="px-4 py-2 flex flex-wrap items-center gap-2 border-b border-base-700/60">
            <span className="text-sm font-medium text-ink-100 mr-auto">Jobs</span>
            {(['queue', 'failed', 'recent'] as const).map(v => (
              <button key={v} className={view === v ? 'btn-secondary !px-4 !py-2' : 'btn-ghost !px-4 !py-2'} onClick={() => setView(v)} aria-pressed={view === v}>
                {v === 'queue' ? 'Queue' : v === 'failed' ? 'Failed or review' : 'Recent'}
              </button>
            ))}
          </div>
          {queue.isError && <p className="p-4 text-xs text-danger">{apiErrorMessage(queue.error)}</p>}
          {!queue.isLoading && (queue.data ?? []).length === 0 && <p className="p-4 text-xs text-ink-500">Nothing here.</p>}
          <ul className="divide-y divide-base-700/60">
            {(queue.data ?? []).map(j => (
              <li key={j.id} className="px-4 py-2 flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge tone={JOB_TONE[j.status]} label={j.statusLabel} dot />
                <span className="text-sm text-ink-100 truncate max-w-full">{j.sourceFilename}</span>
                <span className="text-ink-500">attempt {j.attempt}/{j.maxAttempts}{j.agentName ? ` · ${j.agentName}` : ''}{j.qcErrorCount !== undefined ? ` · ${j.qcErrorCount} QC errors` : ''}</span>
                {j.errorMessage && <span className="basis-full text-danger">{j.errorMessage}</span>}
                <span className="ml-auto flex gap-2">
                  {(j.status === 'FAILED' || j.status === 'CANCELLED') && <button className="btn-ghost !px-2 !py-2" onClick={() => retry.mutate(j)}>Retry</button>}
                  {['WAITING', 'CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING'].includes(j.status) && (
                    <button className="btn-ghost !px-2 !py-2" onClick={async () => { if (await confirmDialog(`Cancel the CAD job for ${j.sourceFilename}?`)) cancel.mutate(j); }}>Cancel</button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <p className="text-xs text-ink-500">
          Privacy: a CAD workstation reports only AutoCAD availability, CPU load, free memory, agent version and job status.
          It never takes screenshots or records applications, window titles, keyboard or mouse activity.
        </p>
      </div>
    </div>
  );
}

function AgentRow({ agent: a, onToggle, onRevoke, onSaved }: { agent: CadAgent; onToggle: () => void; onRevoke: () => void; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [policy, setPolicy] = useState<CadAgentPolicy>(a.policy);
  const save = useMutation({ mutationFn: () => updateCadAgent(a.id, { policy }), onSuccess: () => { setEditing(false); onSaved(); } });
  const state = agentState(a);
  return (
    <li className="px-4 py-2 text-xs space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={state.tone} label={state.label} dot />
        <span className="text-sm text-ink-100">{a.name}</span>
        <span className="text-ink-500">
          {a.autocadProduct ?? 'AutoCAD not detected'}{a.agentVersion ? ` · agent ${a.agentVersion}` : ''}
          {a.lastHeartbeatAt ? ` · seen ${new Date(a.lastHeartbeatAt).toLocaleString()}` : ' · never seen'}
        </span>
        {!a.revokedAt && (
          <details className="ml-auto relative">
            <summary className="btn-ghost !px-2 !py-2 cursor-pointer list-none" aria-label={`Actions for ${a.name}`}>⋯</summary>
            <div className="absolute right-0 z-10 panel p-2 flex flex-col gap-2 min-w-40">
              <button className="btn-ghost !px-2 !py-2 text-left" onClick={() => setEditing(e => !e)}>Scheduling policy</button>
              <button className="btn-ghost !px-2 !py-2 text-left" onClick={onToggle}>{a.enabled ? 'Disable' : 'Enable'}</button>
              <button className="btn-ghost !px-2 !py-2 text-left text-danger" onClick={onRevoke}>Revoke</button>
            </div>
          </details>
        )}
      </div>
      <div className="text-ink-500">
        {a.revokedAt ? `Revoked ${new Date(a.revokedAt).toLocaleString()}${a.revokedReason ? `: ${a.revokedReason}` : ''}`
          : <>
              {REASON[a.availabilityReason ?? ''] ?? a.availabilityReason ?? ''}
              {a.currentJobFilename ? ` · now: ${a.currentJobFilename}` : ''}
              {a.cpuLoadPct !== undefined ? ` · CPU ${a.cpuLoadPct}%` : ''}
              {a.memoryAvailableMb !== undefined ? ` · ${(a.memoryAvailableMb / 1024).toFixed(1)} GB free` : ''}
              {a.qcToolSha256 ? ` · QC tool ${a.qcToolSha256.slice(0, 12)}…` : ''}
            </>}
      </div>
      {editing && (
        <div className="panel p-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <PolicyField label="Working hours from" value={policy.workingHoursStart ?? ''} placeholder="07:00" onChange={v => setPolicy(p => ({ ...p, workingHoursStart: v }))} />
          <PolicyField label="to" value={policy.workingHoursEnd ?? ''} placeholder="19:00" onChange={v => setPolicy(p => ({ ...p, workingHoursEnd: v }))} />
          <PolicyField label="Idle after (minutes)" value={String(policy.idleMinutes ?? 5)} onChange={v => setPolicy(p => ({ ...p, idleMinutes: Number(v) || 0 }))} />
          <PolicyField label="Min free memory (MB)" value={String(policy.minFreeMemoryMb ?? 2048)} onChange={v => setPolicy(p => ({ ...p, minFreeMemoryMb: Number(v) || 2048 }))} />
          <div className="col-span-2 sm:col-span-4 flex gap-2">
            <button className="btn-secondary !px-4 !py-2" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save policy'}</button>
            <button className="btn-ghost !px-4 !py-2" onClick={() => { setPolicy(a.policy); setEditing(false); }}>Cancel</button>
            {save.isError && <span className="text-danger">{apiErrorMessage(save.error)}</span>}
          </div>
        </div>
      )}
    </li>
  );
}

function PolicyField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-ink-500">{label}</span>
      <input className="field-input text-xs !py-2" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
    </label>
  );
}

