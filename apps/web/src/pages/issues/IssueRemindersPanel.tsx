import { useState } from 'react';
import aSend from 'react-useanimations/lib/send';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import { Listbox } from '../../components/ui/Listbox';
import { listReminders, broadcastReminder, sendUserReminder } from '../../lib/api/issues.api';
import { formatDateTime } from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { issueKeys } from '../../lib/issue-queries';

// ── Reminders tab ─────────────────────────────────────────────────────────
export function RemindersPanel({
  projectId,
  isManager,
  members,
  reminders,
  isLoading,
}: {
  projectId: string;
  isManager: boolean;
  members: { userId: string; firstName?: string; lastName?: string; email?: string }[];
  reminders: Awaited<ReturnType<typeof listReminders>>['data'];
  isLoading: boolean;
}) {
  const queryClient = useQueryClient();
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [userReminderTarget, setUserReminderTarget] = useState('');
  const [userReminderMessage, setUserReminderMessage] = useState('');

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: issueKeys.reminders(projectId) });
  }

  const broadcastMutation = useMutation({
    mutationFn: () => broadcastReminder(projectId, broadcastMessage.trim()),
    onSuccess: () => { setBroadcastMessage(''); invalidate(); },
  });

  const userReminderMutation = useMutation({
    mutationFn: () => sendUserReminder(projectId, userReminderTarget, userReminderMessage.trim()),
    onSuccess: () => { setUserReminderTarget(''); setUserReminderMessage(''); invalidate(); },
  });

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-3xl">
      {isManager && (
        <div className="grid grid-cols-2 gap-4">
          <div className="panel p-4 space-y-2">
            <div className="field-label !mb-0">Broadcast reminder</div>
            <p className="text-xs text-ink-500">Sends to every open (non-closed) issue in this project.</p>
            <textarea
              className="field-input min-h-[64px]"
              placeholder="Reminder message…"
              value={broadcastMessage}
              onChange={(e) => setBroadcastMessage(e.target.value)}
            />
            <AnimatedButton
              animation={aSend}
              onClick={() => broadcastMutation.mutate()}
              disabled={!broadcastMessage.trim() || broadcastMutation.isPending}
              className="btn-primary !px-4 !py-2 "
            >
              {broadcastMutation.isPending ? 'Sending…' : 'Send broadcast'}
            </AnimatedButton>
            {broadcastMutation.isError && <p className="field-error">{apiErrorMessage(broadcastMutation.error)}</p>}
            {broadcastMutation.isSuccess && <p className="text-xs text-ok">Sent to {broadcastMutation.data.remindersSent} issue(s).</p>}
          </div>

          <div className="panel p-4 space-y-2">
            <div className="field-label !mb-0">Per-user reminder</div>
            <p className="text-xs text-ink-500">Sends to one user's open issues only.</p>
            <Listbox className="field-input" aria-label="Reminder recipient" value={userReminderTarget} onChange={(e) => setUserReminderTarget(e.target.value)}>
              <option value="">Select user…</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
              ))}
            </Listbox>
            <textarea
              className="field-input min-h-[64px]"
              placeholder="Reminder message…"
              value={userReminderMessage}
              onChange={(e) => setUserReminderMessage(e.target.value)}
            />
            <AnimatedButton
              animation={aSend}
              onClick={() => userReminderMutation.mutate()}
              disabled={!userReminderTarget || !userReminderMessage.trim() || userReminderMutation.isPending}
              className="btn-primary !px-4 !py-2 "
            >
              {userReminderMutation.isPending ? 'Sending…' : 'Send reminder'}
            </AnimatedButton>
            {userReminderMutation.isError && <p className="field-error">{apiErrorMessage(userReminderMutation.error)}</p>}
            {userReminderMutation.isSuccess && <p className="text-xs text-ok">Sent to {userReminderMutation.data.remindersSent} issue(s).</p>}
          </div>
        </div>
      )}

      <div>
        <div className="field-label">Reminder log</div>
        {isLoading && <p className="text-sm text-ink-500">Loading…</p>}
        <div className="space-y-2">
          {reminders.map((r) => (
            <div key={r.id} className="panel p-4 text-xs">
              <div className="flex items-center gap-2 text-ink-500 mb-2">
                <span className="font-medium text-ink-300">{r.sentByName ?? 'Someone'}</span>
                <span>→</span>
                <span>{r.sentToName ?? 'All open issues'}</span>
                {r.issueNumber && <span className="text-ink-500">· {r.issueNumber}</span>}
                <span className="ml-auto">{formatDateTime(r.createdAt)}</span>
              </div>
              <p className="text-ink-100">{r.message}</p>
            </div>
          ))}
          {reminders.length === 0 && !isLoading && <p className="text-sm text-ink-500">No reminders sent yet.</p>}
        </div>
      </div>
    </div>
  );
}
