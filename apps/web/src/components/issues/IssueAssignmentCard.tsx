import type { IssueDetailItem } from '../../lib/api/issues.api';
import { formatDateTime } from '../../lib/constants/issue-constants';
import type { IssueActivityRow } from './issue-detail-shared';

/** C. Assignment and accountability: the current assignee, the creator (sole verifier) and the assignment history. */
export function IssueAssignmentCard({
  issue,
  activities,
  creatorName,
  canForward,
  onForward,
  nameById,
}: {
  issue: IssueDetailItem;
  activities: IssueActivityRow[] | undefined;
  creatorName: string;
  canForward: boolean;
  onForward: () => void;
  nameById: (id?: string) => string;
}) {
  const assignmentHistory = (activities ?? []).filter((a) => ['assigned', 'forward', 'first_opened'].includes(a.activityType));
  // Only the earliest opening is "the first time"; a later one follows a reopen.
  const firstOpenedId = [...assignmentHistory].filter((a) => a.activityType === 'first_opened')
    .sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)))[0]?.id;
  return (
    <section className="panel p-6 space-y-4" aria-label="Assignment and accountability">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-eyebrow font-bold uppercase tracking-[0.16em] text-ink-500">Who is responsible</h2>
        {canForward && <button onClick={onForward} className="btn-secondary !min-h-[44px]">Forward / Reassign</button>}
      </div>
      <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
        <div className="text-eyebrow text-ink-500">Current responsible person</div>
        <div className="text-sm font-semibold text-ink-100">{issue.assignedToName ?? 'Not assigned'}</div>
      </div>
      <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
        <div className="text-eyebrow text-ink-500">Creator (sole verifier, cannot be transferred)</div>
        <div className="text-sm font-semibold text-ink-100">{creatorName}</div>
      </div>
      {assignmentHistory.length > 0 && (
        <div>
          <div className="text-eyebrow text-ink-500 mb-2">Assignment history</div>
          <ul className="space-y-2 text-xs text-ink-300">
            {assignmentHistory.map((a) => (
              <li key={a.id}>
                <span className="text-ink-500">{formatDateTime(a.createdAt)}</span>{' '}
                {a.activityType === 'forward'
                  ? <>{a.performedByName ?? 'Someone'} forwarded it from {nameById(a.fromValue)} to <b className="text-ink-100">{nameById(a.toValue)}</b>{a.content ? `: ${a.content}` : ''}</>
                  : a.activityType === 'assigned'
                    ? <>{a.performedByName ?? 'Someone'} assigned it to <b className="text-ink-100">{nameById(a.toValue)}</b></>
                    : <>{a.performedByName ?? 'The assignee'} {a.id === firstOpenedId ? 'opened it for the first time' : 'opened it again after it was reopened'}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
