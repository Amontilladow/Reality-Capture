import aForce from 'react-useanimations/lib/alertTriangle';
import aPaperclip from 'react-useanimations/lib/paperclip';
import aBack from 'react-useanimations/lib/arrowLeft';
import aEdit from 'react-useanimations/lib/edit';
import aMail from 'react-useanimations/lib/mail';
import aClose from 'react-useanimations/lib/xSquare';
import aSend from 'react-useanimations/lib/send';
import aTool from 'react-useanimations/lib/tool';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aVoid from 'react-useanimations/lib/slash';
import { AnimatedButton, AnimatedLabel } from '../ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getSnagItem, updateSnagItem, deleteSnagItem, getSnagActivities, addSnagComment,
  forwardSnag, forceSnagStatus, uploadSnagAttachment, verifySnagItem,
  type SnagListItem, type UpdateSnagPayload,
} from '../../lib/api/snagging.api';
import { getMembers } from '../../lib/api/projects.api';
import { EmailComposerModal } from '../email/EmailComposerModal';
import { EmailHistoryList } from '../email/EmailHistoryList';
import { InlineRiskAssessment } from '../risk/RiskIntelligenceSection';
import { useAuthStore } from '../../store/auth.store';
import {
  SNAG_STATUS_LABELS, SNAG_PRIORITY_LABELS,
  SNAG_STATUSES, getSnagDeadlineTimer, TIMER_BADGE_CLASS, isSnagManager, formatDate, formatDateTime,
} from '../../lib/constants/snagging-constants';
import { SNAG_STATUS_TONE, SNAG_PRIORITY_TONE } from '../../lib/status-tone';
import { StatusBadge } from '../ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import type { SnagStatus } from '@engineeringos/types';
import { Listbox } from '../ui/Listbox';
import { TakePhotoButton } from '../ui/TakePhotoButton';
import { formatBytes } from '../../lib/format';
import { PaperclipIcon } from '../ui/icons';
import { FileAttachmentLink } from '../file-viewer/FileAttachmentLink';
import { projectKeys, snagKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

export function SnagDetail({
  projectId,
  snagId,
  onBack,
  onEdit,
}: {
  projectId: string;
  snagId: string;
  onBack: () => void;
  onEdit: (snag: SnagListItem) => void;
}) {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const can = useProjectAccess(projectId);
  const isManager = isSnagManager(currentUser?.companyRole);

  const [comment, setComment] = useState('');
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardTo, setForwardTo] = useState('');
  const [forwardComment, setForwardComment] = useState('');
  const [forceStatusValue, setForceStatusValue] = useState<SnagStatus | ''>('');
  const [attachComment, setAttachComment] = useState('');
  const [composeEmailOpen, setComposeEmailOpen] = useState(false);

  const snagQuery = useQuery({
    queryKey: snagKeys.detail(projectId, snagId),
    queryFn: () => getSnagItem(projectId, snagId),
  });

  const activitiesQuery = useQuery({
    queryKey: ['snag-activities', projectId, snagId],
    queryFn: () => getSnagActivities(projectId, snagId),
  });

  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => getMembers(projectId),
  });

  function invalidateAll() {
    queryClient.invalidateQueries({ queryKey: snagKeys.detail(projectId, snagId) });
    queryClient.invalidateQueries({ queryKey: ['snag-activities', projectId, snagId] });
    queryClient.invalidateQueries({ queryKey: snagKeys.all(projectId) });
    queryClient.invalidateQueries({ queryKey: snagKeys.summary(projectId) });
  }

  const statusMutation = useMutation({
    mutationFn: (status: NonNullable<UpdateSnagPayload['status']>) => updateSnagItem(projectId, snagId, { status }),
    onSuccess: invalidateAll,
  });

  // RBAC Phase 3: a dedicated endpoint, not statusMutation above; this one
  // also works for someone granted only the narrower verify_snag_items
  // permission (not manage_project_records), who'd get a 403 from the
  // generic PATCH statusMutation hits.
  const verifyMutation = useMutation({
    mutationFn: () => verifySnagItem(projectId, snagId),
    onSuccess: invalidateAll,
  });

  const commentMutation = useMutation({
    mutationFn: () => addSnagComment(projectId, snagId, comment.trim()),
    onSuccess: () => {
      setComment('');
      queryClient.invalidateQueries({ queryKey: ['snag-activities', projectId, snagId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteSnagItem(projectId, snagId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: snagKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: snagKeys.summary(projectId) });
      onBack();
    },
  });

  const forwardMutation = useMutation({
    mutationFn: () => forwardSnag(projectId, snagId, { toUserId: forwardTo, comment: forwardComment || undefined }),
    onSuccess: () => {
      setForwardOpen(false);
      setForwardTo('');
      setForwardComment('');
      invalidateAll();
    },
  });

  const forceStatusMutation = useMutation({
    mutationFn: () => forceSnagStatus(projectId, snagId, forceStatusValue as SnagStatus),
    onSuccess: () => {
      setForceStatusValue('');
      invalidateAll();
    },
  });

  const attachMutation = useMutation({
    mutationFn: (file: File) => uploadSnagAttachment(projectId, snagId, file, attachComment || undefined),
    onSuccess: () => {
      setAttachComment('');
      queryClient.invalidateQueries({ queryKey: ['snag-activities', projectId, snagId] });
    },
  });

  const snag = snagQuery.data;

  if (snagQuery.isLoading) return <div className="p-4 sm:p-6 text-sm text-ink-500">Loading…</div>;
  if (!snag) return <div className="p-4 sm:p-6 text-sm text-danger">Snag item not found.</div>;

  const timer = getSnagDeadlineTimer(snag.dueDate, snag.status);
  const members = membersQuery.data ?? [];

  return (
    <div className="p-4 sm:p-6 max-w-5xl space-y-6">
      <AnimatedButton animation={aBack} onClick={onBack} className="btn-ghost !px-2 !py-2 ">
        Back to snagging
      </AnimatedButton>

      {/* Header card */}
      <div className="panel tick-frame p-6 space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="text-xs font-mono text-ink-500 mb-2">{snag.snagNumber ?? snag.id}</div>
            <h2 className="font-display text-xl font-bold tracking-tight text-ink-100 mb-4 max-w-3xl">{snag.title}</h2>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge tone={SNAG_STATUS_TONE[snag.status]} label={SNAG_STATUS_LABELS[snag.status]} />
              <StatusBadge tone={SNAG_PRIORITY_TONE[snag.priority]} label={SNAG_PRIORITY_LABELS[snag.priority]} />
              <span className={`badge ${TIMER_BADGE_CLASS[timer.state]}`} title={`Due ${formatDate(snag.dueDate)}`}>
                {timer.label}
              </span>
              {snag.trade && <span className="badge bg-base-700 text-ink-500">{snag.trade}</span>}
              {snag.location && <span className="badge bg-base-700 text-ink-500">{snag.location}</span>}
            </div>
          </div>
          <div className="flex flex-col gap-2 items-end">
            {can.snagsEdit && (
              <AnimatedButton animation={aEdit} onClick={() => onEdit(snag)} className="btn-secondary !px-4 !py-2 ">Edit</AnimatedButton>
            )}
            {can.emailSend && (
              <AnimatedButton animation={aMail} onClick={() => setComposeEmailOpen(true)} className="btn-secondary !px-4 !py-2 ">Email</AnimatedButton>
            )}
            {can.snagsContribute && (
              <AnimatedButton animation={forwardOpen ? aClose : aSend} onClick={() => setForwardOpen((v) => !v)} className="btn-secondary !px-4 !py-2 ">
                {forwardOpen ? 'Cancel forward' : 'Forward'}
              </AnimatedButton>
            )}
            {can.snagsDelete && (
              <AnimatedButton animation={aTrash} interaction="hover"
                onClick={async () => { if (await confirmDialog('Delete this snag item? This cannot be undone.')) deleteMutation.mutate(); }}
                disabled={deleteMutation.isPending}
                className="btn-danger !px-4 !py-2 "
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
              </AnimatedButton>
            )}
            {deleteMutation.isError && <p className="field-error">{apiErrorMessage(deleteMutation.error)}</p>}
          </div>
        </div>

        {/* Forward form */}
        {forwardOpen && can.snagsContribute && (
          <div className="pt-4 border-t border-base-600 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <Listbox aria-label="Forward to" className="field-input" value={forwardTo} onChange={(e) => setForwardTo(e.target.value)}>
                <option value="">Forward to…</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                ))}
              </Listbox>
              <input
                className="field-input"
                placeholder="Optional note…"
                value={forwardComment}
                onChange={(e) => setForwardComment(e.target.value)}
              />
            </div>
            <AnimatedButton
              animation={aSend}
              onClick={() => forwardMutation.mutate()}
              disabled={!forwardTo || forwardMutation.isPending}
              className="btn-primary !px-4 !py-2 "
            >
              {forwardMutation.isPending ? 'Forwarding…' : 'Send forward'}
            </AnimatedButton>
            {forwardMutation.isError && <p className="field-error">{apiErrorMessage(forwardMutation.error)}</p>}
          </div>
        )}

        {/* Status actions: snagging's two-step closure (fixed -> verified)
            is simpler than Issues' linear flow, so this ports the same three
            conditional buttons the old SnagItemDetailModal used, rather than
            a full stepper. */}
        <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-base-600">
          {snag.status === 'open' && can.snagsEdit && (
            <AnimatedButton animation={aTool} onClick={() => statusMutation.mutate('fixed')} disabled={statusMutation.isPending} className="btn-secondary !px-4 !py-2 ">
              Mark as fixed
            </AnimatedButton>
          )}
          {snag.status === 'fixed' && can.snagsVerify && (
            <AnimatedButton animation={aCheckCircle} onClick={() => verifyMutation.mutate()} disabled={verifyMutation.isPending} className="btn-secondary !px-4 !py-2 ">
              Verify
            </AnimatedButton>
          )}
          {snag.status !== 'void' && can.snagsEdit && (
            <AnimatedButton animation={aVoid} onClick={() => statusMutation.mutate('void')} disabled={statusMutation.isPending} className="btn-secondary !px-4 !py-2 ">
              Void
            </AnimatedButton>
          )}
        </div>
        {statusMutation.isError && <p className="field-error">{apiErrorMessage(statusMutation.error)}</p>}
        {verifyMutation.isError && <p className="field-error">{apiErrorMessage(verifyMutation.error)}</p>}

        {/* Admin force-status override */}
        {isManager && can.snagsContribute && (
          <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-base-600">
            <span className="text-xs text-ink-500 font-medium">Admin override</span>
            <Listbox aria-label="Force status"
              className="field-input w-auto"
              value={forceStatusValue}
              onChange={(e) => setForceStatusValue(e.target.value as SnagStatus)}
            >
              <option value="">Force status to…</option>
              {SNAG_STATUSES.map((s) => (
                <option key={s} value={s}>{SNAG_STATUS_LABELS[s]}</option>
              ))}
            </Listbox>
            <AnimatedButton
              animation={aForce}
              onClick={() => forceStatusMutation.mutate()}
              disabled={!forceStatusValue || forceStatusMutation.isPending}
              className="btn-danger !px-4 !py-2 "
            >
              {forceStatusMutation.isPending ? 'Forcing…' : 'Force'}
            </AnimatedButton>
            {forceStatusMutation.isError && <p className="field-error">{apiErrorMessage(forceStatusMutation.error)}</p>}
          </div>
        )}
      </div>

      {/* Description + details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="panel p-6">
          <div className="field-label">Description</div>
          <p className="text-sm text-ink-300">{snag.description || '—'}</p>
        </div>
        <div className="panel p-6 space-y-2 text-sm">
          <div className="field-label">Details</div>
          <DetailRow label="Trade" value={snag.trade || '—'} />
          <DetailRow label="Location" value={snag.location || '—'} />
          <DetailRow label="Raised by" value={snag.createdByName ?? '—'} />
          <DetailRow label="Assignee" value={snag.assignedToName ?? 'Unassigned'} />
          <DetailRow label="Due" value={formatDate(snag.dueDate)} />
          {snag.fixedAt && <DetailRow label="Fixed" value={formatDateTime(snag.fixedAt)} />}
          {snag.verifiedAt && <DetailRow label="Verified" value={formatDateTime(snag.verifiedAt)} />}
        </div>
      </div>

      <InlineRiskAssessment projectId={projectId} nodeType="snag_item" entityId={snagId} />

      {/* Email history: Phase 3G */}
      <div className="panel p-6">
        <div className="field-label mb-2">Email history</div>
        <EmailHistoryList projectId={projectId} relatedRecordType="snag_item" relatedRecordId={snagId} />
      </div>

      {/* Activity / comments */}
      <div className="panel p-6">
        <div className="field-label">Activity ({activitiesQuery.data?.length ?? 0})</div>
        <div className="space-y-2 mb-4">
          {(activitiesQuery.data ?? []).map((a) => (
            <div key={a.id} className="rounded-lg border border-ink-100/10 bg-base-900/40 p-4 text-sm">
              <div className="flex items-center gap-2 text-xs text-ink-500 mb-2">
                <span className="font-medium text-ink-300">{a.performedByName ?? 'Someone'}</span>
                <span>{snagActivityLabel(a.activityType, a.fromValue, a.toValue)}</span>
                <span className="ml-auto">{formatDateTime(a.createdAt)}</span>
              </div>
              {a.content && <p className="text-ink-100">{a.content}</p>}
              {a.attachmentName && (
                a.attachmentReadUrl ? (
                  <FileAttachmentLink url={a.attachmentReadUrl} name={a.attachmentName} className="mt-2 flex items-center gap-2 text-xs text-blueprint hover:text-blueprint-hover bg-base-700/40 rounded px-2 py-2 w-fit">
                    <PaperclipIcon className="w-3.5 h-3.5" strokeWidth={1.8} />
                    <span className="underline">{a.attachmentName}</span>
                    {a.attachmentSizeBytes != null && (
                      <span className="text-ink-500">({formatBytes(Number(a.attachmentSizeBytes))})</span>
                    )}
                  </FileAttachmentLink>
                ) : (
                  <div className="mt-2 flex items-center gap-2 text-xs text-ink-300 bg-base-700/40 rounded px-2 py-2 w-fit">
                    <PaperclipIcon className="w-3.5 h-3.5" strokeWidth={1.8} />
                    <span>{a.attachmentName}</span>
                    {a.attachmentSizeBytes != null && (
                      <span className="text-ink-500">({formatBytes(Number(a.attachmentSizeBytes))})</span>
                    )}
                  </div>
                )
              )}
            </div>
          ))}
          {activitiesQuery.data?.length === 0 && <p className="text-sm text-ink-500">No activity yet.</p>}
        </div>

        {can.snagsContribute && (
          <div className="flex gap-2 mb-2">
            <input
              className="field-input"
              placeholder="Add a comment…"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && comment.trim()) commentMutation.mutate(); }}
            />
            <AnimatedButton animation={aSend} onClick={() => commentMutation.mutate()} disabled={!comment.trim() || commentMutation.isPending} className="btn-primary !px-4">
              Send
            </AnimatedButton>
          </div>
        )}
        {commentMutation.isError && <p className="field-error">{apiErrorMessage(commentMutation.error)}</p>}

        {/* File attachment upload */}
        <div className="flex items-center gap-2">
          <input
            className="field-input flex-1"
            placeholder="Attachment note (optional)…"
            value={attachComment}
            onChange={(e) => setAttachComment(e.target.value)}
          />
          <AnimatedLabel animation={aPaperclip} className="btn-secondary !px-4 !py-2 cursor-pointer shrink-0">
            {attachMutation.isPending ? 'Uploading…' : 'Attach file'}
            <input
              type="file"
              className="hidden"
              disabled={attachMutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) attachMutation.mutate(file);
                e.target.value = '';
              }}
            />
          </AnimatedLabel>
          <TakePhotoButton
            className="btn-secondary !px-4 !py-2 shrink-0"
            disabled={attachMutation.isPending}
            onPhoto={(file) => attachMutation.mutate(file)}
          />
        </div>
        {attachMutation.isError && <p className="field-error">{apiErrorMessage(attachMutation.error)}</p>}
      </div>

      <EmailComposerModal
        open={composeEmailOpen}
        onClose={() => setComposeEmailOpen(false)}
        projectId={projectId}
        prefill={{ subject: `${snag.snagNumber ?? ''}: ${snag.title}`.trim(), relatedRecordType: 'snag_item', relatedRecordId: snag.id }}
      />
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="text-ink-500 w-24 shrink-0">{label}</span>
      <span className="text-ink-100 font-medium">{value}</span>
    </div>
  );
}

function snagActivityLabel(type: string, from?: string, to?: string): string {
  if (type === 'status_change') return `changed status: ${from ?? '?'} → ${to ?? '?'}`;
  if (type === 'status_force') return `force-changed status: ${from ?? '?'} → ${to ?? '?'}`;
  if (type === 'forward') return 'forwarded the snag item';
  return 'commented';
}



