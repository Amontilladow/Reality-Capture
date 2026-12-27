import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { scheduleIssueReminder, cancelIssueReminder, type IssueDetailItem, type PendingIssueReminder } from '../../lib/api/issues.api';
import { formatDateTime } from '../../lib/constants/issue-constants';
import { issueKeys } from '../../lib/issue-queries';
import { apiErrorMessage } from '../../lib/api/client';
import { AnimatedButton } from '../ui/AnimatedIcon';
import aClock from 'react-useanimations/lib/clock';

/** "Schedule a reminder" form for the assignee. Stays mounted (rendering nothing while closed), so a draft survives closing. */
export function IssueReminderPanel({
  open,
  projectId,
  issueId,
  issue,
  onClose,
  onScheduled,
}: {
  open: boolean;
  projectId: string;
  issueId: string;
  issue: IssueDetailItem;
  onClose: () => void;
  onScheduled: () => void;
}) {
  const queryClient = useQueryClient();
  const [reminderWhen, setReminderWhen] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');

  const scheduleReminderMutation = useMutation({
    mutationFn: () => scheduleIssueReminder(projectId, issueId, { scheduledFor: new Date(reminderWhen).toISOString(), message: reminderMessage.trim() }),
    onSuccess: () => {
      onScheduled();
      setReminderWhen('');
      setReminderMessage('');
      queryClient.invalidateQueries({ queryKey: issueKeys.scheduledReminders(projectId, issueId) });
    },
  });

  if (!open) return null;

  return (
    <section className="panel p-6 space-y-4">
      <div className="flex items-center justify-between"><h2 className="text-base font-bold">Schedule a reminder</h2><button onClick={onClose} className="btn-ghost">Cancel</button></div>
      {!issue.assignedTo ? (
        <p className="text-sm text-ink-500">This issue has no assignee yet. Assign it to someone before scheduling a reminder.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="datetime-local" className="field-input" aria-label="Remind at" value={reminderWhen} onChange={(e) => setReminderWhen(e.target.value)} />
            <input className="field-input" placeholder={`Message for ${issue.assignedToName ?? 'the assignee'}…`} value={reminderMessage} onChange={(e) => setReminderMessage(e.target.value)} />
          </div>
          <AnimatedButton
            animation={aClock}
            onClick={() => scheduleReminderMutation.mutate()}
            disabled={!reminderWhen || !reminderMessage.trim() || scheduleReminderMutation.isPending}
            className="btn-primary"
          >
            {scheduleReminderMutation.isPending ? 'Scheduling…' : 'Schedule reminder'}
          </AnimatedButton>
          {scheduleReminderMutation.isError && <p className="field-error">{apiErrorMessage(scheduleReminderMutation.error)}</p>}
        </>
      )}
    </section>
  );
}

/** The issue's pending scheduled reminders, each with Cancel; nothing when there are none. */
export function IssueScheduledReminders({
  projectId,
  issueId,
  reminders,
}: {
  projectId: string;
  issueId: string;
  reminders: PendingIssueReminder[] | undefined;
}) {
  const queryClient = useQueryClient();

  const cancelReminderMutation = useMutation({
    mutationFn: (reminderId: string) => cancelIssueReminder(projectId, issueId, reminderId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: issueKeys.scheduledReminders(projectId, issueId) }),
  });

  if ((reminders?.length ?? 0) === 0) return null;

  return (
    <section className="panel p-6 space-y-2">
      <h2 className="text-base font-bold text-ink-100">Scheduled reminders</h2>
      {reminders!.map((r) => (
        <div key={r.id} className="flex items-start gap-2 text-xs">
          <div className="min-w-0 flex-1">
            <div className="text-ink-500">{formatDateTime(r.scheduledFor)}</div>
            <div className="text-ink-100">{r.message}</div>
          </div>
          <button onClick={() => cancelReminderMutation.mutate(r.id)} disabled={cancelReminderMutation.isPending} className="btn-ghost !px-2 shrink-0">Cancel</button>
        </div>
      ))}
    </section>
  );
}
