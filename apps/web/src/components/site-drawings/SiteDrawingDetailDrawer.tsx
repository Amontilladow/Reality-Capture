import { AnimatedButton } from '../ui/AnimatedIcon';
import { siteDrawingKeys } from '../../lib/query-keys';
import aTrash from 'react-useanimations/lib/trash2';
import aDownload from 'react-useanimations/lib/download';
import aEdit from 'react-useanimations/lib/edit';
import aBell from 'react-useanimations/lib/notification4';
import aRefresh from 'react-useanimations/lib/refresh2';
import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import {
  getSiteDrawing, listSiteDrawingRevisions, getSiteDrawingDownloadUrl, setSiteDrawingWorkflowStatus,
  startOfflinePackage, completeOfflinePackage, removeOfflinePackage, listOfflinePackages, deleteSiteDrawing,
  getSiteDrawingNotifyMe, setSiteDrawingNotifyMe, reExtractSiteDrawingFields,
  SITE_DRAWING_SELECTABLE_STATUSES, type SiteDrawingWorkflowStatus, type SiteDrawingRevision, type ExtractedDrawingFields,
} from '../../lib/api/site-drawings.api';
import { computeContentHash, saveOfflinePackage, deleteOfflinePackage } from '../../lib/site-drawings-offline';
import { SiteDrawingPdfViewer } from './SiteDrawingPdfViewer';
import { ShareQrModal } from '../qr/ShareQrModal';
import { AddRevisionModal } from './AddRevisionModal';
import { EditSiteDrawingModal } from './EditSiteDrawingModal';
import { ChangeContractorModal } from './ChangeContractorModal';
import {
  WORKFLOW_STATUS_LABELS, WORKFLOW_STATUS_TONE, sourceProviderLabel, formatVerifiedAt, formatDate, formatFileSize,
  needsApprovalWarning, isConfirmedCurrent, DOCUMENT_CLASSIFICATION_LABELS, siteDrawingOverlay, supersededWatermarkLine,
} from './siteDrawingDisplay';
import { useAuthStore } from '../../store/auth.store';
import { useDocumentPermissions } from '../../lib/hooks/use-document-permissions';
import { FileViewerModal, type FileViewerSource } from '../file-viewer/FileViewerModal';
import { isPdfName } from '../../lib/document-upload';
import { canDownloadDrawingPdfByRole, documentDownloadBlockReason, downloadsApprovedOnlyByRole, DOCUMENT_CATEGORY_RULES, fileExtensionOf, isEdarGoverned, isEdarReleased } from '@engineeringos/types';
import { EngineeringReviewPanel } from './edar/EngineeringReviewPanel';
import { SubmitForReviewModal } from './edar/SubmitForReviewModal';
import { M4ReleaseBadge, edarOverlay } from './edar/edarDisplay';

// Status controls are shown to any signed-in viewer; there's no
// company-role -> OrgCategory mapping on the frontend to gate them with
// precisely (the real matrix lives server-side in org-permission.types.ts),
// and the brief itself warns against relying on a hidden button as the
// actual access control. The real gate is the API's own
// RequireCategoryAction('drawings', 'approve', ...) guard; an unauthorized
// attempt here just surfaces that 403 through the existing error display.
export function SiteDrawingDetailDrawer({ projectId, drawingId, onClose }: {
  projectId: string; drawingId: string; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const can = useDocumentPermissions(projectId);
  const [addRevisionOpen, setAddRevisionOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [contractorOpen, setContractorOpen] = useState(false);
  const [reExtractPrefill, setReExtractPrefill] = useState<ExtractedDrawingFields | null>(null);
  const [reExtractEmptyMessage, setReExtractEmptyMessage] = useState(false);
  const [tab, setTab] = useState<'viewer' | 'review' | 'history'>('viewer');
  // Set when the server already burned the EDAR stamp into the served copy, so the viewer does not draw a second one.
  const [servedStamped, setServedStamped] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewingRevision, setViewingRevision] = useState<SiteDrawingRevision | null>(null);
  const [viewerError, setViewerError] = useState('');
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineError, setOfflineError] = useState('');

  const drawingQuery = useQuery({ queryKey: siteDrawingKeys.detail(projectId, drawingId), queryFn: () => getSiteDrawing(projectId, drawingId) });
  const notifyMeQuery = useQuery({ queryKey: siteDrawingKeys.notifyMe(projectId, drawingId), queryFn: () => getSiteDrawingNotifyMe(projectId, drawingId) });
  const revisionsQuery = useQuery({ queryKey: siteDrawingKeys.revisions(projectId, drawingId), queryFn: () => listSiteDrawingRevisions(projectId, drawingId) });
  const offlinePackagesQuery = useQuery({ queryKey: siteDrawingKeys.offlinePackages(projectId), queryFn: () => listOfflinePackages(projectId) });

  const drawing = drawingQuery.data;
  const revision = drawing?.currentRevision ?? null;
  // Projects Documents Hub: anything that is not a Site Drawing is a document (material, calculation, method statement).
  const isDocument = Boolean(drawing?.documentCategory && drawing.documentCategory !== 'SITE_DRAWING');
  const offlinePackage = offlinePackagesQuery.data?.find((p) => p.revisionId === revision?.id);
  // EDAR: Site Drawings are governed by M4 Engineering release; one rule for every download/share button here, the
  // same rule the API enforces.
  const governed = isEdarGoverned(drawing?.documentCategory);
  const blockReason = (rev: SiteDrawingRevision) => (user ? documentDownloadBlockReason(user.companyRole, rev, drawing?.documentCategory) : 'Sign in to download.');

  const statusMutation = useMutation({
    mutationFn: (status: SiteDrawingWorkflowStatus) => {
      if (!revision) throw new Error('No revision to update.');
      return setSiteDrawingWorkflowStatus(projectId, drawingId, revision.id, status);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.detail(projectId, drawingId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.revisions(projectId, drawingId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.dashboardStats(projectId) });
    },
  });

  const notifyMeMutation = useMutation({
    mutationFn: (notify: boolean) => setSiteDrawingNotifyMe(projectId, drawingId, notify),
    onSuccess: (result) => {
      queryClient.setQueryData(siteDrawingKeys.notifyMe(projectId, drawingId), result);
    },
  });

  // Re-reads the drawing's own already-stored file against the CURRENT
  // extraction engine -- for a drawing still sitting on an older,
  // now-fixed extraction bug's output (or whose file genuinely couldn't
  // be read and fell back to its filename). Read-only on the server;
  // a non-null result opens the Edit modal pre-filled for review, never
  // applied automatically.
  const reExtractMutation = useMutation({
    mutationFn: () => reExtractSiteDrawingFields(projectId, drawingId),
    onSuccess: (fields) => {
      setReExtractEmptyMessage(!fields);
      if (fields) setReExtractPrefill(fields);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteSiteDrawing(projectId, drawingId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.dashboardStats(projectId) });
      onClose();
    },
  });

  // Save the CURRENT revision as a PDF file. Offered to the Construction Team, Technical Coordinator and Technical
  // Manager; the API refuses it for superseded revisions and writes an audit entry for every download.
  const [pdfBusy, setPdfBusy] = useState(false);
  // Word, Excel and PowerPoint documents (every category except Site Drawings) open in the shared file viewer instead
  // of the PDF viewer, and download as the file they are.
  const [officeViewer, setOfficeViewer] = useState<FileViewerSource | null>(null);
  const officeFileName = (rev: SiteDrawingRevision) => `${drawing?.drawingNumber ?? 'document'}_Rev-${rev.revisionNumber}.${fileExtensionOf(rev.storageKey)}`.replace(/[^\w.-]+/g, '_');
  function openOffice(rev: SiteDrawingRevision) {
    setViewerError('');
    setViewingRevision(rev);
    setOfficeViewer({
      filename: officeFileName(rev),
      getUrl: async () => (await getSiteDrawingDownloadUrl(projectId, rev.id)).url,
      onDownload: user && !blockReason(rev) ? () => { void downloadPdf(rev); } : undefined,
      banner: rev.isSuperseded ? 'SUPERSEDED: this revision is not for use. Open the current revision.' : undefined,
    });
  }
  async function downloadPdf(rev: SiteDrawingRevision) {
    setViewerError('');
    setPdfBusy(true);
    try {
      const { url } = await getSiteDrawingDownloadUrl(projectId, rev.id, 'download');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blobUrl = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = isPdfName(rev.storageKey) ? `${drawing?.drawingNumber ?? 'drawing'}_Rev-${rev.revisionNumber}.pdf`.replace(/[^\w.-]+/g, '_') : officeFileName(rev);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    } catch (err) {
      setViewerError(apiErrorMessage(err));
    } finally {
      setPdfBusy(false);
    }
  }

  async function openViewer(rev: SiteDrawingRevision) {
    setViewerError('');
    setViewerUrl(null);
    setViewingRevision(rev);
    try {
      const res = await getSiteDrawingDownloadUrl(projectId, rev.id);
      setServedStamped(Boolean(res.edarStamp));
      setViewerUrl(res.url);
    } catch (err) {
      setViewerError(apiErrorMessage(err));
    }
  }

  // Explicit, opt-in download (brief section 8): fetches the file once
  // through the same short-lived authorized URL the viewer uses, verifies
  // its integrity against the server's own content hash when one exists,
  // and only reports COMPLETE if the bytes actually arrived intact. A
  // failed or interrupted download is reported FAILED, never silently
  // treated as success.
  async function downloadForOffline() {
    if (!revision) return;
    setOfflineError('');
    setOfflineBusy(true);
    const pkg = await startOfflinePackage(projectId, revision.id).catch((err) => {
      setOfflineError(apiErrorMessage(err));
      setOfflineBusy(false);
      return null;
    });
    if (!pkg) return;
    try {
      const { url } = await getSiteDrawingDownloadUrl(projectId, revision.id, 'download');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const contentHash = await computeContentHash(blob);
      if (revision.contentHash && revision.contentHash !== contentHash) {
        throw new Error('Downloaded file failed integrity verification.');
      }
      await saveOfflinePackage({ packageId: pkg.id, revisionId: revision.id, drawingId, blob, contentHash, fileSizeBytes: blob.size });
      await completeOfflinePackage(projectId, pkg.id, 'COMPLETE', contentHash, blob.size);
    } catch (err) {
      await completeOfflinePackage(projectId, pkg.id, 'FAILED').catch(() => {});
      setOfflineError(apiErrorMessage(err));
    } finally {
      setOfflineBusy(false);
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.offlinePackages(projectId) });
    }
  }

  async function removeOffline() {
    if (!offlinePackage) return;
    setOfflineBusy(true);
    await deleteOfflinePackage(offlinePackage.id).catch(() => {});
    await removeOfflinePackage(projectId, offlinePackage.id).catch(() => {});
    setOfflineBusy(false);
    queryClient.invalidateQueries({ queryKey: siteDrawingKeys.offlinePackages(projectId) });
  }

  return (
    <>
      <Modal open onClose={onClose} title={drawing?.drawingTitle ?? (isDocument ? 'Document' : 'Drawing')} eyebrow={isDocument ? DOCUMENT_CATEGORY_RULES[drawing!.documentCategory!].label : 'Drawing'} wide>
        {!drawing ? (
          <p className="text-sm text-ink-500">Loading…</p>
        ) : (
          <div className="space-y-4">
            {/* Identifier, revision, status, source, verification; all visible without leaving this view (brief section 7).
                The number, revision and approval status lead, large enough to read across a site office. */}
            <section aria-label="Drawing identity" className="panel overflow-hidden">
              <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-end gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-eyebrow font-bold uppercase tracking-[0.16em] text-ink-500">{isDocument ? 'Document No.' : 'Drawing No.'}</p>
                  <p className="mt-2 font-mono text-base sm:text-xl font-semibold text-ink-100 break-words">{drawing.drawingNumber}</p>
                </div>
                <div className="flex items-stretch gap-2 shrink-0">
                  <div className="rounded-lg border border-ink-100/10 bg-base-900/60 px-4 py-2 min-w-24">
                    <p className="text-eyebrow font-bold uppercase tracking-[0.16em] text-ink-500">Revision</p>
                    <p className="mt-0 font-mono text-xl font-bold text-ink-100">{revision?.revisionNumber ?? '—'}</p>
                  </div>
                  <div className="rounded-lg border border-ink-100/10 bg-base-900/60 px-4 py-2">
                    <p className="text-eyebrow font-bold uppercase tracking-[0.16em] text-ink-500">{governed ? 'Consultant status' : 'Approval status'}</p>
                    <div className="mt-2">
                      {revision ? <StatusBadge tone={WORKFLOW_STATUS_TONE[revision.workflowStatus]} label={WORKFLOW_STATUS_LABELS[revision.workflowStatus]} dot /> : '—'}
                    </div>
                  </div>
                </div>
              </div>
              <dl className="grid grid-cols-2 sm:grid-cols-4 border-t border-ink-100/10 text-sm">
                <div className="px-4 sm:px-6 py-2 border-ink-100/10 sm:border-r">
                  <dt className="text-xs text-ink-500">Source</dt>
                  <dd className="text-ink-100">{sourceProviderLabel(drawing.sourceProvider)}</dd>
                </div>
                <div className="px-4 sm:px-6 py-2 border-ink-100/10 sm:border-r">
                  <dt className="text-xs text-ink-500">Last verified</dt>
                  <dd className="text-ink-100">{revision ? formatVerifiedAt(revision.lastVerifiedAt) : '—'}</dd>
                </div>
                <div className="px-4 sm:px-6 py-2 border-ink-100/10 border-t sm:border-t-0 sm:border-r">
                  <dt className="text-xs text-ink-500">Issued</dt>
                  <dd className="text-ink-100">{revision ? formatDate(revision.issueDate) : '—'}</dd>
                </div>
                <div className="px-4 sm:px-6 py-2 border-ink-100/10 border-t sm:border-t-0">
                  <dt className="text-xs text-ink-500">Lifecycle</dt>
                  <dd>{revision?.isSuperseded ? <StatusBadge tone="neutral" label="Superseded" /> : revision ? <StatusBadge tone="info" label="Current revision" /> : '—'}</dd>
                </div>
              </dl>
              {isDocument && (
                <dl className="grid grid-cols-2 sm:grid-cols-4 border-t border-ink-100/10 text-sm">
                  <div className="px-4 sm:px-6 py-2 border-ink-100/10 sm:border-r">
                    <dt className="text-xs text-ink-500">Category</dt>
                    <dd className="text-ink-100">{DOCUMENT_CATEGORY_RULES[drawing.documentCategory!].label}</dd>
                  </div>
                  <div className="px-4 sm:px-6 py-2 border-ink-100/10 sm:border-r">
                    <dt className="text-xs text-ink-500">Discipline</dt>
                    <dd className="text-ink-100">{drawing.discipline ?? '—'}</dd>
                  </div>
                  <div className="px-4 sm:px-6 py-2 border-ink-100/10 border-t sm:border-t-0 sm:border-r">
                    <dt className="text-xs text-ink-500">Contractor</dt>
                    <dd className="text-ink-100 break-words">
                      {drawing.contractorName ?? '—'}
                      {' '}
                      {can.changeContractor && <button type="button" className="text-xs font-semibold text-blueprint underline" onClick={() => setContractorOpen(true)}>Change</button>}
                    </dd>
                  </div>
                  <div className="px-4 sm:px-6 py-2 border-ink-100/10 border-t sm:border-t-0">
                    <dt className="text-xs text-ink-500">Submitted by</dt>
                    <dd className="text-ink-100">{drawing.submissionType === 'subcontractor' ? 'Subcontractor' : drawing.submissionType === 'main_contractor' ? 'Main Contractor' : '—'}</dd>
                  </div>
                </dl>
              )}
              <div className="border-t border-ink-100/10 bg-base-900/40 px-4 sm:px-6 py-2 flex flex-wrap items-center gap-2">
              <AnimatedButton animation={aBell} interaction="hover"
                onClick={() => notifyMeMutation.mutate(!(notifyMeQuery.data?.notifying ?? true))}
                disabled={notifyMeQuery.isLoading || notifyMeMutation.isPending}
                title={notifyMeQuery.data?.notifying === false ? 'Muted -- click to resume notifications for this drawing' : 'Notifying -- click to mute this drawing for yourself'}
                className={`btn-secondary ${notifyMeQuery.data?.notifying === false ? '!text-ink-500' : ''}`}
              >
                {notifyMeQuery.data?.notifying === false ? 'Notifications muted' : 'Notify me'}
              </AnimatedButton>
              {can.editDetails && (
              <AnimatedButton animation={aEdit} interaction="hover"
                onClick={() => setEditOpen(true)}
                className="btn-secondary"
              >
                Edit
              </AnimatedButton>
              )}
              {can.add && (
              <AnimatedButton animation={aRefresh} interaction="hover"
                onClick={() => { setReExtractEmptyMessage(false); reExtractMutation.mutate(); }}
                disabled={reExtractMutation.isPending}
                title="Re-read this drawing's own stored file with the current extraction engine"
                className="btn-ghost"
              >
                {reExtractMutation.isPending ? 'Re-extracting…' : 'Re-extract'}
              </AnimatedButton>
              )}
              {can.delete && (
              <AnimatedButton animation={aTrash} interaction="hover"
                onClick={async () => { if (await confirmDialog('Delete this drawing and its entire revision history? This cannot be undone.')) deleteMutation.mutate(); }}
                disabled={deleteMutation.isPending}
                className="btn-ghost !text-danger sm:ml-auto"
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete drawing'}
              </AnimatedButton>
              )}
              </div>
            </section>
            {deleteMutation.isError && <p className="field-error">{apiErrorMessage(deleteMutation.error)}</p>}
            {notifyMeMutation.isError && <p className="field-error">{apiErrorMessage(notifyMeMutation.error)}</p>}
            {reExtractMutation.isError && <p className="field-error">{apiErrorMessage(reExtractMutation.error)}</p>}
            {reExtractEmptyMessage && <p className="text-xs text-ink-500">Couldn't confidently read anything new from this file -- nothing changed.</p>}

            {revision && needsApprovalWarning(revision.workflowStatus) && (
              <div className="panel p-4 border border-warn/40 bg-warn/5 text-xs text-ink-100">
                This revision’s approval status is {revision.workflowStatus === 'UNKNOWN' ? 'unverified' : 'still under review'}. {!drawing.documentCategory || drawing.documentCategory === 'SITE_DRAWING' ? 'Do not treat it as confirmed current for construction.' : 'Do not treat it as approved yet.'}
              </div>
            )}
            {governed && revision && !revision.isSuperseded && (
              <div className={`panel p-4 flex items-center justify-between gap-2 flex-wrap text-xs border ${revision.m4ReleaseStatus === 'RELEASED' ? 'border-ok/40 bg-ok/5' : 'border-warn/40 bg-warn/5'}`} data-testid="edar-banner">
                <span className="flex items-center gap-2 flex-wrap text-ink-100">
                  <span className="font-semibold">M4 Engineering:</span>
                  <M4ReleaseBadge status={revision.m4ReleaseStatus} />
                  {revision.m4ReleaseStatus === 'RELEASED' ? 'Released for construction.' : 'Not released for construction. The construction team cannot download it yet.'}
                </span>
                <span className="flex items-center gap-2 flex-wrap">
                  {revision.m4ReleaseStatus !== 'RELEASED' && can.add && (
                    <button type="button" className="btn-secondary !px-2 !py-2 text-xs" onClick={() => setSubmitOpen(true)}>Add consultant comments</button>
                  )}
                  {tab !== 'review' && <button type="button" className="text-xs font-semibold text-blueprint underline" onClick={() => setTab('review')}>Open engineering review</button>}
                </span>
              </div>
            )}
            {revision && revision.isSuperseded && (
              <div className="panel p-4 border border-base-500 bg-base-800/60 text-xs text-ink-300">
                A newer revision supersedes this one. Open the Revision History tab to find the current revision.
              </div>
            )}
            {viewingRevision?.isSuperseded && (
              <div role="alert" data-testid="superseded-view-banner" className="panel p-4 border border-danger/60 bg-danger/10 text-xs text-danger font-semibold">
                SUPERSEDED — {supersededWatermarkLine(drawing.documentCategory)}. Revision {viewingRevision.revisionNumber} is view-only history: it is watermarked on every page and cannot be downloaded.
                Use the current revision for site work.
              </div>
            )}

            {revision && can.approve && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-ink-300">Set approval status</span>
                {SITE_DRAWING_SELECTABLE_STATUSES.map((s) => (
                  <button
                    key={s}
                    // A status code is a document-control decision people act on,
                    // so one stray click no longer sets it (user test 19 Dec 2026).
                    onClick={async () => {
                      if (revision.workflowStatus === s) return;
                      if (await confirmDialog({ message: `Set this revision's status to ${WORKFLOW_STATUS_LABELS[s]}?`, confirmLabel: 'Set status' })) statusMutation.mutate(s);
                    }}
                    disabled={statusMutation.isPending}
                    className={`btn-secondary !px-2 !py-2 ${revision.workflowStatus === s ? '!bg-blueprint/15 !text-blueprint ring-1 ring-inset ring-blueprint/50' : ''}`}
                  >
                    {WORKFLOW_STATUS_LABELS[s]}
                  </button>
                ))}
              </div>
            )}
            {statusMutation.isError && <p className="field-error">{apiErrorMessage(statusMutation.error)}</p>}

            <div className="flex items-center gap-2 border-b border-ink-100/10 overflow-x-auto">
              <button onClick={() => setTab('viewer')} className={`-mb-px px-4 py-2 text-sm font-semibold border-b-2 whitespace-nowrap ${tab === 'viewer' ? 'border-blueprint text-blueprint' : 'border-transparent text-ink-500 hover:text-ink-100'}`}>Viewer</button>
              {governed && (
                <button onClick={() => setTab('review')} className={`-mb-px px-4 py-2 text-sm font-semibold border-b-2 whitespace-nowrap ${tab === 'review' ? 'border-blueprint text-blueprint' : 'border-transparent text-ink-500 hover:text-ink-100'}`}>Engineering review</button>
              )}
              <button onClick={() => setTab('history')} className={`-mb-px px-4 py-2 text-sm font-semibold border-b-2 whitespace-nowrap ${tab === 'history' ? 'border-blueprint text-blueprint' : 'border-transparent text-ink-500 hover:text-ink-100'}`}>Revision history</button>
              <div className="ml-auto flex items-center gap-2 py-2 shrink-0">
                {revision && can.add && (
                  <button onClick={() => setAddRevisionOpen(true)} className="btn-secondary !px-2 !py-2 whitespace-nowrap">Add revision</button>
                )}
              </div>
            </div>

            {tab === 'viewer' && (
              <div className="space-y-2">
                {!viewerUrl && !viewerError && revision && (
                  <div className="panel p-8 text-center">
                    {isPdfName(revision.storageKey)
                      ? <button onClick={() => openViewer(revision)} className="btn-primary">Open PDF</button>
                      : <button onClick={() => openOffice(revision)} className="btn-primary">Open document</button>}
                    {revision.isSuperseded && !isPdfName(revision.storageKey) && (
                      <p role="status" className="mt-4 text-sm font-semibold text-red-400">SUPERSEDED: this revision is not for use. Open the current revision.</p>
                    )}
                  </div>
                )}
                {viewerError && <p className="field-error">{viewerError}</p>}
                {viewerUrl && (
                  <div className="panel tick-frame" style={{ height: 520 }}>
                    <SiteDrawingPdfViewer fileUrl={viewerUrl} overlay={!viewingRevision || servedStamped ? undefined
                      : governed && !viewingRevision.isSuperseded ? edarOverlay(viewingRevision.m4ReleaseStatus) : siteDrawingOverlay(viewingRevision, drawing.documentCategory)} />
                  </div>
                )}

                {/* Offline (brief section 8): unmistakable indicator + last-verified timestamp */}
                {revision && (
                  <div className="panel p-4 flex items-center justify-between gap-4 flex-wrap">
                    <div className="text-xs text-ink-500">
                      {offlinePackage?.status === 'COMPLETE' && (
                        <span className="inline-flex items-center gap-2">
                          <span className="badge bg-ok/15 text-ok">Available offline</span>
                          {formatVerifiedAt(offlinePackage.lastVerifiedAt)} · {formatFileSize(offlinePackage.fileSizeBytes)}
                        </span>
                      )}
                      {offlinePackage?.status === 'STALE' && (
                        <span className="inline-flex items-center gap-2">
                          <span className="badge bg-warn/15 text-warn">Offline copy outdated</span>
                          A newer revision exists. Remove and re-download.
                        </span>
                      )}
                      {!offlinePackage && revision.isSuperseded && 'Superseded revisions are view-only and cannot be downloaded.'}
                      {!revision.isSuperseded && user && (governed || downloadsApprovedOnlyByRole(user.companyRole)) && blockReason(revision) && (
                        <span className="block text-warning">{blockReason(revision)}</span>
                      )}
                      {!offlinePackage && !revision.isSuperseded && !revision.offlineEligibility && 'Not eligible for offline download.'}
                      {!offlinePackage && !revision.isSuperseded && revision.offlineEligibility && 'Not downloaded for offline use.'}
                    </div>
                    <div className="flex items-center gap-2">
                      {(!revision.isSuperseded || !isPdfName(revision.storageKey)) && user && canDownloadDrawingPdfByRole(user.companyRole) && !blockReason(revision) && (
                        <button type="button" onClick={() => downloadPdf(revision)} disabled={pdfBusy} className="btn-secondary !px-2 !py-2">
                          {pdfBusy ? 'Preparing…' : isPdfName(revision.storageKey) ? 'Download PDF' : 'Download file'}
                        </button>
                      )}
                      {!revision.isSuperseded && isPdfName(revision.storageKey) && !(user && (governed || downloadsApprovedOnlyByRole(user.companyRole)) && blockReason(revision)) && (
                        <button type="button" onClick={() => setShareOpen(true)} className="btn-secondary !px-2 !py-2">Share with QR</button>
                      )}
                      {offlinePackage && offlinePackage.status !== 'REMOVED' ? (
                        <AnimatedButton animation={aTrash} interaction="hover" onClick={removeOffline} disabled={offlineBusy} className="btn-ghost !px-2 !py-2 ">Remove offline copy</AnimatedButton>
                      ) : (
                        revision.offlineEligibility && user && isPdfName(revision.storageKey) && !(governed && blockReason(revision)) && (
                          <AnimatedButton animation={aDownload} onClick={downloadForOffline} disabled={offlineBusy} className="btn-secondary !px-2 !py-2 ">
                            {offlineBusy ? 'Downloading…' : 'Download for offline'}
                          </AnimatedButton>
                        )
                      )}
                    </div>
                  </div>
                )}
                {offlineError && <p className="field-error">{offlineError}</p>}
              </div>
            )}

            {tab === 'review' && governed && revision && drawing && (
              <EngineeringReviewPanel projectId={projectId} drawingId={drawing.id} drawingNumber={drawing.drawingNumber} revisionNumber={revision.revisionNumber} />
            )}

            {tab === 'history' && (
              <div className="panel tick-frame divide-y divide-base-700/60">
                {(revisionsQuery.data ?? []).map((r) => (
                  <div key={r.id} className="px-4 py-4 flex items-center justify-between gap-4 flex-wrap" data-testid={`revision-row-${r.revisionNumber}`}>
                    <div>
                      <div className="text-sm text-ink-100 flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-semibold">Rev {r.revisionNumber}</span>
                        {/* Three separate dimensions: lifecycle (this badge), consultant workflow status (right), classification (below) */}
                        {r.isSuperseded
                          ? <StatusBadge tone="neutral" label="Superseded" />
                          : r.id === drawing?.currentRevisionId && <StatusBadge tone="info" label="Current revision" />}
                        {/* A Site Drawing also needs the M4 Engineering release: the consultant's Code A/B alone never clears it for site. */}
                        {isConfirmedCurrent(r.workflowStatus, r.isSuperseded, r.documentClassification) && (!governed || isEdarReleased(r)) && <StatusBadge tone="success" label="Valid for site use" />}
                        {r.documentClassification !== 'CONSTRUCTION' && <StatusBadge tone="neutral" label={DOCUMENT_CLASSIFICATION_LABELS[r.documentClassification]} />}
                        {r.extractionStatus === 'CONFLICT' && <StatusBadge tone="warning" label="Needs review" />}
                      </div>
                      <div className="text-xs text-ink-500 mt-0">
                        Issued {formatDate(r.issueDate)} · {formatFileSize(r.fileSizeBytes)} · {formatVerifiedAt(r.lastVerifiedAt)}
                        {' · '}Received {formatDate(r.createdAt)}
                        {r.sourceProvider ? ` · via ${sourceProviderLabel(r.sourceProvider)}` : ''}
                      </div>
                      {r.reviewNotes && <div className="text-xs text-warn mt-2">{r.reviewNotes}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone={WORKFLOW_STATUS_TONE[r.workflowStatus]} label={WORKFLOW_STATUS_LABELS[r.workflowStatus]} dot />
                      {governed && !r.isSuperseded && <M4ReleaseBadge status={r.m4ReleaseStatus} short />}
                      <button onClick={() => { setTab('viewer'); openViewer(r); }} className="btn-ghost !px-2 !py-2 ">{r.isSuperseded ? 'View (watermarked)' : 'View'}</button>
                    </div>
                  </div>
                ))}
                {(revisionsQuery.data?.length ?? 0) === 0 && <div className="px-4 py-8 text-center text-sm text-ink-500">No revisions yet.</div>}
              </div>
            )}
          </div>
        )}
      </Modal>

      {shareOpen && drawing && (
        <ShareQrModal open onClose={() => setShareOpen(false)} entityType="site_drawing" entityId={drawing.id} projectId={projectId} title={`${drawing.drawingNumber} ${drawing.drawingTitle}`} />
      )}
      <FileViewerModal source={officeViewer} onClose={() => setOfficeViewer(null)} />
      {submitOpen && drawing && revision && (
        <SubmitForReviewModal open onClose={() => setSubmitOpen(false)} projectId={projectId}
          drawings={[{ id: drawing.id, drawingNumber: drawing.drawingNumber, revisionNumber: revision.revisionNumber }]} />
      )}
      {addRevisionOpen && drawing && (
        <AddRevisionModal open onClose={() => setAddRevisionOpen(false)} projectId={projectId} drawingId={drawingId} drawingTitle={drawing.drawingTitle} documentCategory={drawing.documentCategory} />
      )}
      {contractorOpen && drawing && isDocument && (
        <ChangeContractorModal open onClose={() => setContractorOpen(false)} projectId={projectId} drawing={drawing} />
      )}
      {(editOpen || reExtractPrefill) && drawing && (
        <EditSiteDrawingModal
          open onClose={() => { setEditOpen(false); setReExtractPrefill(null); }}
          projectId={projectId} drawing={drawing}
          prefill={reExtractPrefill ? {
            drawingNumber: reExtractPrefill.drawingNumber, drawingTitle: reExtractPrefill.drawingTitle, revisionNumber: reExtractPrefill.revisionNumber,
          } : undefined}
        />
      )}
    </>
  );
}
