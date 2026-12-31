import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  M4_RELEASE_STATUS_LABELS, consultantCodeOf, isEdarActionClosed, type EdarAction, type EdarComment, type EdarDrawingReview,
} from '@engineeringos/types';
import { apiErrorMessage } from '../../../lib/api/client';
import {
  assignEdarActions, assignEdarReviewer, closeEdarActionNoChange, getDrawingReview, getEdarEvidenceUrl, getEdarPeople, holdDrawing, registerEdarComments,
  releaseDrawing, reopenDrawing, respondToEdarAction, resumeDrawing, setEdarExternalApproval, startEngineeringReview,
  uploadEdarEvidence, verifyEdarAction,
} from '../../../lib/api/edar.api';
import { edarKeys, siteDrawingKeys } from '../../../lib/query-keys';
import { useAuthStore } from '../../../store/auth.store';
import { confirmDialog, textDialog } from '../../../store/confirm.store';
import { Listbox } from '../../ui/Listbox';
import { useDocumentPermissions } from '../../../lib/hooks/use-document-permissions';
import { StatusBadge } from '../../ui/Badge';
import { EdarActionBadge, M4ReleaseBadge, SlaCell, formatDateTime } from './edarDisplay';
import { SubmitForReviewModal } from './SubmitForReviewModal';

type Section = 'comments' | 'actions' | 'verification' | 'releases';

// The M4 Engineering review of one drawing, inside the existing drawing drawer (no separate module): consultant
// comments, engineering actions, verification and release history, with the reviewer's decisions where they belong.
// Every rule is enforced by the API; this only decides what to show.
export function EngineeringReviewPanel({ projectId, drawingId, drawingNumber, revisionNumber }: {
  projectId: string; drawingId: string; drawingNumber: string; revisionNumber?: string | null;
}) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const reviewQuery = useQuery({ queryKey: edarKeys.drawing(projectId, drawingId), queryFn: () => getDrawingReview(projectId, drawingId) });
  const r = reviewQuery.data;
  const peopleQuery = useQuery({ queryKey: edarKeys.people(projectId), queryFn: () => getEdarPeople(projectId), enabled: Boolean(r?.canReview) });
  const [section, setSection] = useState<Section>('comments');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [error, setError] = useState('');

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: edarKeys.drawing(projectId, drawingId) });
    queryClient.invalidateQueries({ queryKey: edarKeys.dashboard(projectId) });
    queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
    queryClient.invalidateQueries({ queryKey: siteDrawingKeys.detail(projectId, drawingId) });
  };
  const can = useDocumentPermissions(projectId);
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onMutate: () => setError(''),
    onSuccess: refresh,
    onError: (err) => setError(apiErrorMessage(err)),
  });

  const actions = useMemo(() => (r?.comments ?? []).flatMap((c) => c.actions.filter((a) => a.drawingId === drawingId && a.revisionId === r?.currentRevisionId).map((a) => ({ ...a, comment: c }))), [r, drawingId]);
  const openActions = actions.filter((a) => !isEdarActionClosed(a.status));
  const pendingVerification = actions.filter((a) => a.status === 'PENDING_VERIFICATION');

  if (reviewQuery.isLoading) return <div className="panel p-6 text-sm text-ink-500">Loading engineering review…</div>;
  if (reviewQuery.isError || !r) return <p className="field-error">{apiErrorMessage(reviewQuery.error)}</p>;

  const c = r.cycle;
  const released = r.m4ReleaseStatus === 'RELEASED';
  const onHold = r.m4ReleaseStatus === 'ON_HOLD';
  const consultantCode = consultantCodeOf(c?.consultantStatus ?? null);
  const canRelease = r.canReview && !released && !onHold && openActions.length === 0 && Boolean(consultantCode);

  return (
    <div className="space-y-4" data-testid="engineering-review-panel">
      {/* Status card: consultant status and M4 release status side by side, never merged. */}
      <div className={`panel p-4 space-y-2 border-l-4 ${released ? 'border-ok' : onHold ? 'border-danger' : 'border-warn'}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink-300">M4 Engineering</span>
          <M4ReleaseBadge status={r.m4ReleaseStatus} />
          <span className="text-xs text-ink-500">Consultant: {consultantCode ? (consultantCode === 'A' ? r.settings.codeALabel : r.settings.codeBLabel) : (c?.consultantStatus ?? 'not approved')}</span>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div><dt className="text-ink-500">Reviewer</dt><dd className="text-ink-100">{r.activeRelease?.reviewerName ?? c?.responsibleReviewerName ?? 'Set automatically when reviewed'}</dd></div>
          <div><dt className="text-ink-500">Submitted</dt><dd className="text-ink-100">{c?.submittedAt ? `${formatDateTime(c.submittedAt)}${c.submittedByName ? ` by ${c.submittedByName}` : ''}` : c?.origin === 'backfill' ? 'Existing drawing (no submission)' : 'Not submitted'}</dd></div>
          <div><dt className="text-ink-500">24-hour SLA</dt><dd><SlaCell slaDueAt={c?.slaDueAt} disposed={Boolean(c?.firstDispositionAt)} released={released} /></dd></div>
          <div><dt className="text-ink-500">Open actions</dt><dd className="text-ink-100 tabular-nums">{openActions.length}</dd></div>
        </dl>
        {r.canAssignReviewer && !released && (
          <label className="flex flex-wrap items-center gap-2 text-xs text-ink-500">Reviewer unavailable? Assign
            <Listbox aria-label="Assign reviewer" className="field-input w-auto text-xs !py-2" value="" disabled={act.isPending}
              onChange={(e) => { const id = e.target.value; if (id) act.mutate(() => assignEdarReviewer(projectId, drawingId, id)); }}>
              <option value="">Choose reviewer…</option>
              {(peopleQuery.data?.reviewers ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Listbox>
          </label>
        )}
        {r.activeRelease && (
          <p className="text-xs text-ok">Released for construction by {r.activeRelease.reviewerName} on {formatDateTime(r.activeRelease.releasedAt)} · {r.activeRelease.releaseRef} · Rev {r.activeRelease.revisionNumber}</p>
        )}
        {!released && <p className="text-xs text-warn">Not released for construction. The Construction Team can view this drawing (amber PENDING REVIEW copy) but cannot download it.</p>}
        {onHold && c?.holdReason && <p className="text-xs text-danger">On hold: {c.holdReason}{c.holdClarification ? ` · Clarification needed: ${c.holdClarification}` : ''}</p>}

        <div className="flex flex-wrap gap-2 pt-2">
          {!released && can.add && (
            <button type="button" className="btn-secondary !px-2 !py-2" onClick={() => setSubmitOpen(true)}>
              {c?.submittedAt ? 'Add consultant comments' : 'Submit with consultant comments'}
            </button>
          )}
          {r.canReview && !released && (r.m4ReleaseStatus === 'PENDING_REVIEW' || r.m4ReleaseStatus === 'REVIEW_REQUIRED') && (
            <button type="button" className="btn-secondary !px-2 !py-2" disabled={act.isPending} onClick={() => act.mutate(() => startEngineeringReview(projectId, drawingId))}>Start review</button>
          )}
          {r.canReview && !released && (
            <button
              type="button" className="btn-primary !px-4 !py-2" disabled={!canRelease || act.isPending}
              title={canRelease ? 'Issue the M4 Engineering release' : openActions.length ? `${openActions.length} action(s) still open` : onHold ? 'Resume the review first' : 'The consultant status must be A or B'}
              onClick={async () => {
                if (await confirmDialog({ message: `Release ${drawingNumber} Rev ${revisionNumber ?? ''} for construction? The Construction Team will be able to download it with the green M4 ENGINEERING RELEASED stamp.`, confirmLabel: 'Release for construction' })) {
                  act.mutate(() => releaseDrawing(projectId, drawingId));
                }
              }}
            >
              {actions.length ? 'Release for construction' : 'Accept and release for construction'}
            </button>
          )}
          {r.canReview && !released && !onHold && (
            <button type="button" className="btn-ghost !px-2 !py-2" disabled={act.isPending} onClick={async () => {
              const reason = await textDialog({ title: 'Place this drawing on hold?', message: 'The review pauses until the clarification arrives. The SLA records this as the engineering disposition.', confirmLabel: 'Place on hold', input: { label: 'Reason', required: true } });
              if (!reason) return;
              const clarification = await textDialog({ title: 'What clarification is needed?', message: 'From whom, and about what. You can leave this empty.', confirmLabel: 'Save', input: { label: 'Clarification needed' } });
              act.mutate(() => holdDrawing(projectId, drawingId, reason, clarification || undefined));
            }}>Place on hold</button>
          )}
          {r.canReview && onHold && c?.holdKind === 'engineering' && (
            <button type="button" className="btn-secondary !px-2 !py-2" disabled={act.isPending} onClick={() => act.mutate(() => resumeDrawing(projectId, drawingId))}>Resume review</button>
          )}
          {r.canReview && released && (
            <button type="button" className="btn-ghost !px-2 !py-2" disabled={act.isPending} onClick={async () => {
              const reason = await textDialog({ title: 'Withdraw the release?', message: 'The drawing stops being downloadable for construction until it is released again. The release stays on record.', confirmLabel: 'Withdraw release', tone: 'danger', input: { label: 'Reason', required: true } });
              if (reason) act.mutate(() => reopenDrawing(projectId, drawingId, reason));
            }}>Withdraw release</button>
          )}
          {c?.responsibleReviewerName && !released && (
            <span className="text-xs text-ink-300">Reviewer: {c.responsibleReviewerName}</span>
          )}
        </div>
        {error && <p className="field-error">{error}</p>}
      </div>

      <div className="flex items-center gap-2 border-b border-ink-100/10 overflow-x-auto" role="tablist" aria-label="Engineering review sections">
        {([
          ['comments', `Consultant comments (${r.comments.length})`],
          ['actions', `Engineering actions (${openActions.length})`],
          ['verification', `Verification (${pendingVerification.length})`],
          ['releases', `Release history (${r.releases.length})`],
        ] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={section === k} onClick={() => setSection(k)}
            className={`-mb-px px-2 py-2 text-xs font-semibold border-b-2 whitespace-nowrap ${section === k ? 'border-blueprint text-blueprint' : 'border-transparent text-ink-500 hover:text-ink-100'}`}>{label}</button>
        ))}
      </div>

      {section === 'comments' && <CommentsSection review={r} projectId={projectId} drawingId={drawingId} onDone={refresh} />}
      {section === 'actions' && (
        <ActionsSection actions={actions} review={r} projectId={projectId} userId={user?.id} engineers={peopleQuery.data?.engineers ?? []} onDone={refresh} />
      )}
      {section === 'verification' && <VerificationSection actions={actions} review={r} projectId={projectId} userId={user?.id} onDone={refresh} />}
      {section === 'releases' && <ReleasesSection review={r} />}

      {submitOpen && (
        <SubmitForReviewModal open onClose={() => setSubmitOpen(false)} projectId={projectId} drawings={[{ id: drawingId, drawingNumber, revisionNumber }]} onSubmitted={() => refresh()} />
      )}
    </div>
  );
}

function CommentsSection({ review, projectId, drawingId, onDone }: { review: EdarDrawingReview; projectId: string; drawingId: string; onDone: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const add = useMutation({
    mutationFn: () => registerEdarComments(projectId, [{ scope: 'drawing', drawingId, text: text.trim() }]),
    onSuccess: () => { setText(''); onDone(); },
    onError: (err) => setError(apiErrorMessage(err)),
  });
  return (
    <div className="space-y-2">
      {review.comments.length === 0 && <p className="text-sm text-ink-500 panel p-4">No consultant comments registered for this drawing.</p>}
      {review.comments.map((c: EdarComment) => (
        <div key={c.id} className="panel p-4 space-y-2" data-testid={`edar-comment-${c.commentRef}`}>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-semibold text-ink-100">{c.commentRef}</span>
            <StatusBadge tone={c.scope === 'package' ? 'info' : 'neutral'} label={c.scope === 'package' ? `Package: ${c.packageLabel ?? ''}` : 'This drawing'} />
            {c.scope === 'package' && <span className="text-ink-500">{c.closedCount} of {c.affectedCount} drawings closed</span>}
            <StatusBadge tone={c.resolved ? 'success' : 'warning'} label={c.resolved ? 'Resolved' : 'Open'} />
            {c.pageRef && <span className="text-ink-500">Page {c.pageRef}</span>}
            {c.locationRef && <span className="text-ink-500">{c.locationRef}</span>}
            {c.discipline && <span className="text-ink-500">{c.discipline}</span>}
          </div>
          <p className="text-sm text-ink-100 whitespace-pre-wrap">{c.originalText}</p>
          <p className="text-xs text-ink-500">Registered by {c.createdByName ?? 'unknown'} · {formatDateTime(c.createdAt)}</p>
        </div>
      ))}
      {review.m4ReleaseStatus !== 'RELEASED' && (
        <form className="panel p-4 space-y-2" onSubmit={(e) => { e.preventDefault(); setError(''); if (text.trim()) add.mutate(); }}>
          <label className="field-label" htmlFor="edar-new-comment">Register a consultant comment on this drawing</label>
          <textarea id="edar-new-comment" className="field-input min-h-[64px]" value={text} onChange={(e) => setText(e.target.value)} maxLength={8000} />
          {error && <p className="field-error">{error}</p>}
          <div className="flex justify-end"><button type="submit" className="btn-secondary !px-4 !py-2" disabled={add.isPending || !text.trim()}>{add.isPending ? 'Saving…' : 'Register comment'}</button></div>
        </form>
      )}
    </div>
  );
}

type Row = EdarAction & { comment: EdarComment };

function ActionsSection({ actions, review, projectId, userId, engineers, onDone }: {
  actions: Row[]; review: EdarDrawingReview; projectId: string; userId?: string; engineers: { id: string; name: string }[]; onDone: () => void;
}) {
  const [error, setError] = useState('');
  const [assignee, setAssignee] = useState('');
  const [instructions, setInstructions] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [needsChange, setNeedsChange] = useState(true);
  const [needsExternal, setNeedsExternal] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onMutate: () => setError(''), onSuccess: () => { setPicked(new Set()); onDone(); }, onError: (err) => setError(apiErrorMessage(err)) });
  const assignable = actions.filter((a) => a.status === 'OPEN' || a.status === 'ASSIGNED');

  if (actions.length === 0) return <p className="text-sm text-ink-500 panel p-4">No engineering actions. A reviewer can accept and release the drawing when nothing needs changing.</p>;
  return (
    <div className="space-y-2">
      {review.canReview && assignable.length > 0 && (
        <div className="panel p-4 space-y-2">
          <p className="text-xs font-semibold text-ink-300">Assign selected actions ({picked.size})</p>
          <div className="flex flex-wrap gap-2 items-center">
            <Listbox aria-label="Assign to" className="field-input w-auto text-xs !py-2" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Choose engineer…</option>
              {engineers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Listbox>
            <input type="date" aria-label="Due date" className="field-input w-auto text-xs !py-2" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={needsChange} onChange={(e) => setNeedsChange(e.target.checked)} /> Drawing change needed</label>
            <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={needsExternal} onChange={(e) => setNeedsExternal(e.target.checked)} /> Needs consultant/designer approval</label>
          </div>
          <textarea className="field-input min-h-[56px]" aria-label="Instructions" placeholder="Clear instructions for the engineer" value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={4000} />
          <div className="flex justify-end">
            <button type="button" className="btn-primary !px-4 !py-2" disabled={!assignee || picked.size === 0 || run.isPending}
              onClick={() => run.mutate(() => assignEdarActions(projectId, { applicabilityIds: [...picked], assignedTo: assignee, instructions: instructions || undefined, dueDate: dueDate || undefined, requiresDrawingChange: needsChange, requiresExternalApproval: needsExternal }))}>
              Assign
            </button>
          </div>
        </div>
      )}
      {actions.map((a) => (
        <ActionCard key={a.id} a={a} review={review} projectId={projectId} userId={userId} run={run}
          selectable={review.canReview && (a.status === 'OPEN' || a.status === 'ASSIGNED')}
          selected={picked.has(a.id)} onToggle={() => setPicked((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })} />
      ))}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

function ActionCard({ a, review, projectId, userId, run, selectable, selected, onToggle }: {
  a: Row; review: EdarDrawingReview; projectId: string; userId?: string;
  run: { mutate: (fn: () => Promise<unknown>) => void; isPending: boolean }; selectable: boolean; selected: boolean; onToggle: () => void;
}) {
  const [response, setResponse] = useState(a.responseText ?? '');
  const mine = a.assignedTo === userId;
  const canWork = (mine || review.canReview) && a.status === 'ASSIGNED';
  const openEvidence = async (id: string) => { const { url } = await getEdarEvidenceUrl(projectId, id); window.open(url, '_blank', 'noopener'); };
  return (
    <div className="panel p-4 space-y-2" data-testid={`edar-action-${a.comment.commentRef}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {selectable && <input type="checkbox" aria-label={`Select ${a.comment.commentRef}`} checked={selected} onChange={onToggle} />}
        <span className="font-mono font-semibold text-ink-100">{a.comment.commentRef}</span>
        <EdarActionBadge status={a.status} />
        {a.assignedToName && <span className="text-ink-300">Assigned to {a.assignedToName}</span>}
        {a.dueDate && <span className="text-ink-500">Due {a.dueDate}</span>}
        {a.requiresDrawingChange && <StatusBadge tone="neutral" label="Drawing change" />}
        {a.requiresExternalApproval && <StatusBadge tone={a.externalApprovalStatus === 'OBTAINED' ? 'success' : 'warning'} label={a.externalApprovalStatus === 'OBTAINED' ? `Consultant approval: ${a.externalApprovalRef ?? 'obtained'}` : 'Consultant/designer approval pending'} />}
      </div>
      <p className="text-sm text-ink-100 whitespace-pre-wrap">{a.comment.originalText}</p>
      {a.instructions && <p className="text-xs text-ink-300">Instructions: {a.instructions}</p>}
      {a.verificationNote && a.status === 'ASSIGNED' && <p className="text-xs text-danger">Returned: {a.verificationNote}</p>}
      {a.justification && <p className="text-xs text-ok">Closed without change: {a.justification}</p>}
      {a.evidence.length > 0 && (
        <ul className="text-xs space-y-2">
          {a.evidence.map((e) => (
            <li key={e.id}><button type="button" className="underline text-blueprint" onClick={() => void openEvidence(e.id)}>{e.kind === 'revised_drawing' ? 'Revised drawing' : 'Evidence'}: {e.originalFilename}</button> <span className="text-ink-500">· {e.uploadedByName} · {formatDateTime(e.createdAt)}</span></li>
          ))}
        </ul>
      )}
      {canWork && (
        <div className="space-y-2">
          <textarea className="field-input min-h-[56px]" aria-label={`Response to ${a.comment.commentRef}`} placeholder="Your engineering response" value={response} onChange={(e) => setResponse(e.target.value)} maxLength={8000} />
          <div className="flex flex-wrap gap-2 items-center">
            <label className="btn-ghost !px-2 !py-2 text-xs cursor-pointer">Upload revised drawing
              <input type="file" className="sr-only" accept=".pdf,.dwg,.dxf" onChange={(e) => { const f = e.target.files?.[0]; if (f) run.mutate(() => uploadEdarEvidence(projectId, a.id, f, 'revised_drawing')); }} />
            </label>
            <label className="btn-ghost !px-2 !py-2 text-xs cursor-pointer">Attach evidence
              <input type="file" className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" onChange={(e) => { const f = e.target.files?.[0]; if (f) run.mutate(() => uploadEdarEvidence(projectId, a.id, f, 'supporting')); }} />
            </label>
            {a.requiresExternalApproval && a.externalApprovalStatus !== 'OBTAINED' && (
              <button type="button" className="btn-ghost !px-2 !py-2 text-xs" onClick={async () => { const ref = await textDialog({ title: 'Record the consultant/designer approval?', message: 'Internal approval cannot replace it.', confirmLabel: 'Record approval', input: { label: 'Reference (transmittal, letter or RFI)', required: true, multiline: false } }); if (ref) run.mutate(() => setEdarExternalApproval(projectId, a.id, 'OBTAINED', ref)); }}>Record external approval</button>
            )}
            <button type="button" className="btn-secondary !px-2 !py-2 text-xs ml-auto" disabled={run.isPending} onClick={() => run.mutate(() => respondToEdarAction(projectId, a.id, response, false))}>Save</button>
            <button type="button" className="btn-primary !px-2 !py-2 text-xs" disabled={run.isPending || !response.trim()} onClick={() => run.mutate(() => respondToEdarAction(projectId, a.id, response, true))}>Submit for verification</button>
          </div>
        </div>
      )}
      {review.canReview && !isEdarActionClosed(a.status) && a.status !== 'PENDING_VERIFICATION' && (
        <button type="button" className="btn-ghost !px-2 !py-2 text-xs" disabled={run.isPending} onClick={async () => {
          const j = await textDialog({ title: 'Close without a drawing change?', message: 'Record why no drawing change is needed. It is kept with the release record.', confirmLabel: 'Close comment', input: { label: 'Engineering justification', required: true } });
          if (j) run.mutate(() => closeEdarActionNoChange(projectId, a.id, j));
        }}>Close: no drawing change needed</button>
      )}
    </div>
  );
}

function VerificationSection({ actions, review, projectId, userId, onDone }: { actions: Row[]; review: EdarDrawingReview; projectId: string; userId?: string; onDone: () => void }) {
  const [error, setError] = useState('');
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onMutate: () => setError(''), onSuccess: onDone, onError: (err) => setError(apiErrorMessage(err)) });
  const pending = actions.filter((a) => a.status === 'PENDING_VERIFICATION');
  const done = actions.filter((a) => a.status === 'VERIFIED' || a.status === 'CLOSED_NO_CHANGE');
  return (
    <div className="space-y-2">
      {pending.length === 0 && <p className="text-sm text-ink-500 panel p-4">Nothing waiting for verification.</p>}
      {pending.map((a) => (
        <div key={a.id} className="panel p-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs"><span className="font-mono font-semibold">{a.comment.commentRef}</span><EdarActionBadge status={a.status} /><span className="text-ink-300">Rectified by {a.rectifiedByName ?? 'unknown'}</span></div>
          <p className="text-sm text-ink-100 whitespace-pre-wrap">{a.responseText}</p>
          {review.canReview && a.rectifiedBy !== userId ? (
            <div className="flex gap-2 justify-end">
              <button type="button" className="btn-ghost !px-2 !py-2 text-xs" disabled={run.isPending} onClick={async () => { const n = await textDialog({ title: 'Return this action to the engineer?', message: 'Say what still needs doing.', confirmLabel: 'Return', input: { label: 'What is missing', required: true } }); if (n) run.mutate(() => verifyEdarAction(projectId, a.id, 'return', n)); }}>Return</button>
              <button type="button" className="btn-primary !px-2 !py-2 text-xs" disabled={run.isPending} onClick={() => run.mutate(() => verifyEdarAction(projectId, a.id, 'accept'))}>Verify</button>
            </div>
          ) : review.canReview ? <p className="text-xs text-warn">You rectified this action, so another reviewer must verify it.</p> : null}
        </div>
      ))}
      {done.length > 0 && (
        <div className="panel divide-y divide-base-700/60">
          {done.map((a) => (
            <div key={a.id} className="px-4 py-2 text-xs flex flex-wrap gap-2 items-center">
              <span className="font-mono font-semibold">{a.comment.commentRef}</span><EdarActionBadge status={a.status} />
              <span className="text-ink-300">{a.status === 'VERIFIED' ? `Verified by ${a.verifiedByName} · rectified by ${a.rectifiedByName ?? '—'}` : `Closed by ${a.verifiedByName}`}</span>
              <span className="text-ink-500">{formatDateTime(a.verifiedAt)}</span>
            </div>
          ))}
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

function ReleasesSection({ review }: { review: EdarDrawingReview }) {
  return (
    <div className="space-y-2">
      {review.releases.length === 0 && <p className="text-sm text-ink-500 panel p-4">This drawing has never been released for construction by M4 Engineering.</p>}
      {review.releases.map((x) => (
        <div key={x.id} className={`panel p-4 space-y-2 border-l-4 ${x.invalidatedAt ? 'border-ink-500' : 'border-ok'}`}>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-semibold text-ink-100">{x.releaseRef}</span>
            <StatusBadge tone={x.invalidatedAt ? 'neutral' : 'success'} label={x.invalidatedAt ? 'No longer valid' : 'Active release'} />
            <span className="text-ink-300">Rev {x.revisionNumber} · {x.releaseMode === 'direct' ? 'Accepted directly' : 'After actions verified'}</span>
          </div>
          <p className="text-xs text-ink-300">Released by {x.reviewerName} ({x.authorizedRole.replace(/_/g, ' ')}) on {formatDateTime(x.releasedAt)} · consultant status {consultantCodeOf(x.consultantStatus) ?? x.consultantStatus}</p>
          {x.verificationSummary.length > 0 && <p className="text-xs text-ink-500">Closed comments: {x.verificationSummary.map((v) => `${v.commentRef} (${v.status === 'VERIFIED' ? `verified by ${v.verifiedBy ?? '—'}` : 'no change'})`).join(', ')}</p>}
          {x.invalidatedAt && <p className="text-xs text-ink-500">Ended {formatDateTime(x.invalidatedAt)}: {x.invalidatedReason}</p>}
        </div>
      ))}
      {review.events.length > 0 && (
        <details className="panel p-4 text-xs">
          <summary className="cursor-pointer font-semibold text-ink-300">Audit trail ({review.events.length})</summary>
          <ul className="mt-2 space-y-2">
            {review.events.map((e) => (
              <li key={e.id} className="text-ink-500">{formatDateTime(e.createdAt)} · {e.actorName ?? 'System'} · {e.action.replace(/[._]/g, ' ')}{e.toStatus ? ` → ${M4_RELEASE_STATUS_LABELS[e.toStatus as keyof typeof M4_RELEASE_STATUS_LABELS] ?? e.toStatus}` : ''}{e.revisionNumber ? ` (Rev ${e.revisionNumber})` : ''}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
