import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkforceEnrollmentCode } from '@engineeringos/types';
import { createWorkforceEnrollmentCode, getMyTeam, listWorkforceDevices, revokeWorkforceDevice } from '../../lib/api/workforce.api';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { Listbox } from '../ui/Listbox';
import { WORKFORCE_AGENT_INSTALLER_URL, deviceState } from './device-state';
import { workforceKeys } from '../../lib/query-keys';

const STATE_LABEL = { online: 'Reporting', offline: 'Not reporting', never: 'Never reported', removed: 'Removed' } as const;
const STATE_CLASS = { online: 'text-ok', offline: 'text-warn', never: 'text-warn', removed: 'text-ink-500' } as const;

// Screenshots and activity come only from the M4OS Workforce Agent on each Windows PC. The website cannot
// capture anyone's screen, so a company with no PC enrolled sees nothing however much M4OS is used.
export function WorkforceDevicesAdmin() {
  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: workforceKeys.devices(), queryFn: listWorkforceDevices });
  const people = useQuery({ queryKey: workforceKeys.team(), queryFn: getMyTeam });
  const [userId, setUserId] = useState('');
  const [code, setCode] = useState<WorkforceEnrollmentCode | null>(null);

  const newCode = useMutation({
    mutationFn: () => createWorkforceEnrollmentCode(userId),
    onSuccess: (c) => setCode(c),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeWorkforceDevice(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.devices() }),
  });

  const list = devices.data ?? [];
  const live = list.filter((d) => deviceState(d) !== 'removed');
  const reporting = live.filter((d) => deviceState(d) === 'online').length;

  return (
    <section className="space-y-4" aria-label="Capture PCs">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Capture PCs</h2>
      <p className="text-sm text-ink-300 max-w-3xl">
        Activity and screenshots are recorded only on Windows PCs that have the M4OS Workforce Agent installed. Using the M4OS website
        records nothing. Enroll each employee&apos;s PC once with a code from here.
      </p>

      <div className="stat-grid">
        <div className="panel px-4 py-2"><div className="text-xs text-ink-500">PCs enrolled</div><div className="text-xl text-ink-100 tabular-nums">{live.length}</div></div>
        <div className="panel px-4 py-2"><div className="text-xs text-ink-500">Reporting now</div><div className="text-xl text-ink-100 tabular-nums">{reporting}</div></div>
      </div>

      <div className="panel tick-frame p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-display text-sm font-bold text-ink-100 mr-auto">Add a PC</div>
          <a className="btn-secondary !px-4 !py-2" href={WORKFORCE_AGENT_INSTALLER_URL} rel="noopener noreferrer">Download installer (Windows)</a>
        </div>
        <ol className="list-decimal pl-4 text-xs text-ink-300 space-y-2">
          <li>Choose the employee who uses the PC and create a code. It works once and expires after 7 days.</li>
          <li>On that PC, signed in as that employee, download the installer and run it. No administrator rights are needed. If Windows
            shows &quot;Windows protected your PC&quot;, choose More info, then Run anyway.</li>
          <li>Enter the code. The agent starts at once and at every sign-in, and the PC shows below as Reporting.</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <Listbox aria-label="Employee" className="field-input !py-2 w-72 max-w-full" value={userId} onChange={(e) => { setUserId(e.target.value); setCode(null); }}>
            <option value="">Choose the employee…</option>
            {(people.data ?? []).map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
          </Listbox>
          <button className="btn-primary" disabled={!userId || newCode.isPending} onClick={() => newCode.mutate()}>
            {newCode.isPending ? 'Creating…' : 'Create enrollment code'}
          </button>
        </div>
        {newCode.isError && <p className="field-error">{apiErrorMessage(newCode.error)}</p>}
        {code && (
          <div className="space-y-2 text-xs" data-testid="enrollment-code">
            <div className="text-ink-300">Code for {code.employee.name}, valid until {new Date(code.expiresAt).toLocaleString()}. It is shown only once:</div>
            <div className="font-mono text-lg text-ink-100 select-all">{code.code}</div>
            <details>
              <summary className="cursor-pointer text-ink-500">For IT: silent install from PowerShell, run as the employee</summary>
              <pre className="font-mono text-ink-100 whitespace-pre-wrap break-all panel p-2 mt-2 select-all">{`.\\M4OS-WorkforceAgent-Setup.exe /VERYSILENT /SUPPRESSMSGBOXES /CODE=${code.code}`}</pre>
            </details>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="px-4 py-2 text-sm font-medium text-ink-100 border-b border-base-700/60">Enrolled PCs</div>
        {devices.isLoading && <p className="p-4 text-xs text-ink-500">Loading…</p>}
        {devices.isError && <p className="p-4 field-error">{apiErrorMessage(devices.error)}</p>}
        {revoke.isError && <p className="p-4 field-error">{apiErrorMessage(revoke.error)}</p>}
        {!devices.isLoading && list.length === 0 && <p className="p-4 text-xs text-ink-500">No PC enrolled yet, so nothing is being captured.</p>}
        <ul className="divide-y divide-base-700/60">
          {list.map((d) => {
            const state = deviceState(d);
            return (
              <li key={d.id} className="px-4 py-2 flex flex-wrap items-center gap-2 text-sm">
                <div className="mr-auto min-w-0">
                  <div className="text-ink-100">{d.userName || d.userEmail || 'Unknown employee'}</div>
                  <div className="text-xs text-ink-500">
                    {d.hostname || 'PC'}{d.agentVersion ? ` · agent ${d.agentVersion}` : ''}
                    {d.lastSeenAt ? ` · last report ${new Date(d.lastSeenAt).toLocaleString()}` : ''}
                  </div>
                </div>
                <span className={`text-xs ${STATE_CLASS[state]}`}>{STATE_LABEL[state]}</span>
                {state !== 'removed' && (
                  <button className="btn-ghost !px-4 !py-2 text-danger" disabled={revoke.isPending}
                    onClick={async () => {
                      if (await confirmDialog(`Remove ${d.hostname || 'this PC'} for ${d.userName || 'this employee'}? Its agent stops capturing at once. Enrolling it again needs a new code.`)) revoke.mutate(d.id);
                    }}>
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
