import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { RFI_DISCIPLINE_LABELS, DRAWING_UPDATE_STATUS_LABELS, PROJECT_ORGANIZATION_SLOT_LABELS } from '@engineeringos/types';
import {
  markRfiDrawingApplied, markRfiDrawingNotApplied, markRfiDrawingSentToSite, markRfiDrawingNotSentToSite,
  remindRfiDrawingUpdate, type RfiListItem,
} from '../../../lib/api/rfis.api';
import { RFI_WORKFLOW_STATUS_LABELS, RFI_PRIORITY_LABELS, DRAWING_IMPACT_BADGE_CLASS, getRfiDeadlineTimer } from '../../../lib/constants/rfi-constants';
import { TIMER_BADGE_CLASS, formatDeadline, formatDateTime } from '../../../lib/constants/issue-constants';
import { RFI_WORKFLOW_STATUS_TONE, RFI_PRIORITY_TONE } from '../../../lib/status-tone';
import { StatusBadge } from '../../../components/ui/Badge';
import { apiErrorMessage } from '../../../lib/api/client';

/** Subject, status/priority/deadline badges, and the drawing-update toggles. */
export function RfiStatusStrip({ projectId, rfi, canEditQuery, canManageRfis, onChanged }: {
  projectId: string;
  rfi: RfiListItem;
  canEditQuery: boolean;
  canManageRfis: boolean;
  onChanged: () => void;
}) {
  const markDrawingAppliedMutation = useMutation({
    mutationFn: () => markRfiDrawingApplied(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const markDrawingNotAppliedMutation = useMutation({
    mutationFn: () => markRfiDrawingNotApplied(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const markDrawingSentToSiteMutation = useMutation({
    mutationFn: () => markRfiDrawingSentToSite(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const markDrawingNotSentToSiteMutation = useMutation({
    mutationFn: () => markRfiDrawingNotSentToSite(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const [reminderSent, setReminderSent] = useState(false);
  const remindDrawingMutation = useMutation({
    mutationFn: () => remindRfiDrawingUpdate(projectId, rfi.id),
    onSuccess: () => setReminderSent(true),
  });

  const dueTimer = getRfiDeadlineTimer(rfi.dueDate, rfi.status);

  return (
    <div className="flex items-start justify-between gap-4 flex-wrap">
      <div>
        <h2 className="font-display text-xl font-bold tracking-tight text-ink-100 mb-4 max-w-3xl">{rfi.subject}</h2>
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge tone={RFI_WORKFLOW_STATUS_TONE[rfi.status]} label={RFI_WORKFLOW_STATUS_LABELS[rfi.status]} />
          <StatusBadge tone={RFI_PRIORITY_TONE[rfi.priority]} label={RFI_PRIORITY_LABELS[rfi.priority]} />
          {rfi.discipline && (
            <span className="badge bg-base-700 text-ink-500">
              {RFI_DISCIPLINE_LABELS[rfi.discipline]}
              {rfi.discipline === 'other' && rfi.disciplineOther ? ` (${rfi.disciplineOther})` : ''}
            </span>
          )}
          {/* The timer of a finished RFI only repeats its status ("Closed" twice). */}
          {dueTimer.label !== RFI_WORKFLOW_STATUS_LABELS[rfi.status] && (
            <span className={`badge ${TIMER_BADGE_CLASS[dueTimer.state]}`} title={`Due ${formatDeadline(rfi.dueDate)}`}>
              {dueTimer.label}
            </span>
          )}
          {/* Drawing/Model Updated never shows any control at all when
              status is 'no'; there is deliberately no third "not
              applicable" state to render around (see migration 044's
              own comment). */}
          {(rfi.drawingImpactLevel ?? 'no') !== 'no' && (
            <>
              <span className={DRAWING_IMPACT_BADGE_CLASS}>
                Drawing/Model Updated: {DRAWING_UPDATE_STATUS_LABELS[rfi.drawingImpactLevel ?? 'no']}
              </span>
              {canEditQuery && (
                <button
                  onClick={() => (rfi.drawingUpdateApplied ? markDrawingNotAppliedMutation.mutate() : markDrawingAppliedMutation.mutate())}
                  disabled={markDrawingAppliedMutation.isPending || markDrawingNotAppliedMutation.isPending}
                  className={`badge ${rfi.drawingUpdateApplied ? 'bg-ok/15 text-ok' : 'bg-base-600 text-ink-300'} cursor-pointer`}
                  title="Whether the drawing/model itself has been updated"
                >
                  {rfi.drawingUpdateApplied ? '✓ Applied' : 'Not applied'}
                </button>
              )}
              {canEditQuery && (
                <button
                  onClick={() => (rfi.drawingUpdateSentToSite ? markDrawingNotSentToSiteMutation.mutate() : markDrawingSentToSiteMutation.mutate())}
                  disabled={markDrawingSentToSiteMutation.isPending || markDrawingNotSentToSiteMutation.isPending}
                  className={`badge ${rfi.drawingUpdateSentToSite ? 'bg-ok/15 text-ok' : 'bg-base-600 text-ink-300'} cursor-pointer`}
                  title="Whether the updated drawing/model has been sent to the site team"
                >
                  {rfi.drawingUpdateSentToSite ? '✓ Sent to site' : 'Not sent to site'}
                </button>
              )}
              {!rfi.drawingUpdateApplied && canManageRfis && (
                <button
                  onClick={() => remindDrawingMutation.mutate()}
                  disabled={remindDrawingMutation.isPending}
                  className="text-blueprint hover:text-blueprint-hover text-xs underline"
                >
                  {remindDrawingMutation.isPending ? 'Sending…' : reminderSent ? 'Reminder sent' : 'Send reminder'}
                </button>
              )}
            </>
          )}
        </div>
        {remindDrawingMutation.isError && <p className="field-error mt-2">{apiErrorMessage(remindDrawingMutation.error)}</p>}
        {markDrawingSentToSiteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(markDrawingSentToSiteMutation.error)}</p>}
        {markDrawingNotSentToSiteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(markDrawingNotSentToSiteMutation.error)}</p>}
        {/* Who closed it, as which party; historical RFIs closed before
            this shipped have all four fields null and render nothing
            extra here, no placeholder/error. Additive only; the
            audit-events timeline below is untouched. */}
        {rfi.status === 'closed' && rfi.closedAt && (
          <p className="text-xs text-ink-500 mt-2">
            Closed by {rfi.closedByName ?? rfi.closedByExternalEmail ?? 'Unknown'}
            {rfi.closedAsOrganizationSlot ? ` (${PROJECT_ORGANIZATION_SLOT_LABELS[rfi.closedAsOrganizationSlot]})` : ''}
            {' on '}{formatDateTime(rfi.closedAt)}
          </p>
        )}
      </div>
    </div>
  );
}
