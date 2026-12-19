import { confirmDialog } from '../store/confirm.store';
import { useState } from 'react';
import { AnimatedButton } from '../components/ui/AnimatedIcon';
import aUpload from 'react-useanimations/lib/upload';
import aPlus from 'react-useanimations/lib/plusCircle';
import aTrash from 'react-useanimations/lib/trash2';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  RFI_DISCIPLINES, RFI_DISCIPLINE_LABELS, RFI_IMPACT_LEVELS, RFI_IMPACT_LEVEL_LABELS, DRAWING_UPDATE_STATUS_LABELS,
  RFI_ORIGINS, RFI_ORIGIN_LABELS,
  type RfiImpactLevel,
} from '@engineeringos/types';
import { PageHeader } from '../components/layout/PageHeader';
import { RegisterList, RegisterRow, registerDate, shortStatusCode } from '../components/ui/Register';
import { PageTabs, rfiTabs } from '../components/layout/PageTabs';
import { Pagination } from '../components/ui/Pagination';
import { usePage } from '../lib/usePage';
import { RfiFormModal } from '../components/RfiFormModal';
import { RfiNoticeLetterModal } from '../components/RfiNoticeLetterModal';
import { UploadRfiModal } from '../components/UploadRfiModal';
import {
  listRfis, getRfiSummary, updateRfi, markRfiDrawingApplied, markRfiDrawingNotApplied,
  markRfiDrawingSentToSite, markRfiDrawingNotSentToSite, remindRfiDrawingUpdate, bulkDeleteRfis,
  type RfiListItem,
} from '../lib/rfis.api';
import { getProject, getMembers } from '../lib/projects.api';
import {
  RFI_STATUS_LABELS, RFI_WORKFLOW_STATUS_LABELS,
  RFI_PRIORITY_LABELS, isRfiOverdue, formatDate,
} from '../lib/rfi-constants';
import { getDeadlineTimer, TIMER_BADGE_CLASS } from '../lib/issue-constants';
import { RFI_WORKFLOW_STATUS_TONE, RFI_PRIORITY_TONE } from '../lib/status-tone';
import { StatusBadge } from '../components/ui/Badge';
import { apiErrorMessage } from '../lib/api';
import { useAuthStore } from '../store/auth.store';
import { Listbox } from '../components/ui/Listbox';

// Warning-colored badge classes for the Cost/Time impact columns; uses
// this codebase's `warn` token, same as RFI_WORKFLOW_STATUS_BADGE_CLASS's
// own under_review entry (bg-warn/15 text-warn), per the ticket's explicit
// "warning-colored" call-out.
const COST_IMPACT_BADGE_CLASS = 'badge bg-warn/15 text-warn';
const TIME_IMPACT_BADGE_CLASS = 'badge bg-warn/15 text-warn';

// Falls back to the legacy boolean when the 4-state level field is absent,
// same precedence the backend and RfiDetailPage/RfiFormModal already use.
function effectiveImpactLevel(level: RfiListItem['costImpactLevel'], legacyBool: boolean | undefined) {
  return level ?? (legacyBool ? 'yes' : 'no');
}

export default function RfisPage({ view }: { view: 'main' | 'subcontractor' }) {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const [status, setStatus] = useState('');
  const [discipline, setDiscipline] = useState('');
  const [costImpactLevel, setCostImpactLevel] = useState('');
  const [timeImpactLevel, setTimeImpactLevel] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [origin, setOrigin] = useState('');
  // ?new=1 (the Overview's quick actions) opens the form straight away.
  const [newParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(newParams.get('new') === '1');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [letterRfi, setLetterRfi] = useState<RfiListItem | null>(null);

  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const membersQuery = useQuery({
    queryKey: ['project-members', projectId],
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });

  // A subcontractor project member gets read-only access to the Main
  // Contractor window and full raise-your-own access to the Subcontractor
  // window; SubcontractorRfiAccessGuard enforces this server-side
  // regardless; this just keeps the UI from offering actions that would
  // 403. Everyone else (including on the Subcontractor window, where any
  // main-contractor staff can still raise one on a subcontractor's behalf)
  // sees the normal, unrestricted controls.
  const myMembership = (membersQuery.data ?? []).find((m) => m.userId === currentUser?.id);
  const isSubcontractor = myMembership?.role === 'subcontractor';
  const readOnly = view === 'main' && isSubcontractor;
  // Mirrors RfiDetailPage.tsx's canDeleteRfi: the bulk-delete route is
  // gated server-side on 'manage_project_records', which only super_admin
  // and project_lead hold by default.
  const canDelete = currentUser?.companyRole === 'super_admin' || myMembership?.role === 'project_lead';
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const summaryQuery = useQuery({
    queryKey: ['rfi-summary', projectId, view],
    queryFn: () => getRfiSummary(projectId!, view),
    enabled: Boolean(projectId),
  });

  const [page, setPage] = usePage(['rfis', projectId, view, status, discipline, costImpactLevel, timeImpactLevel, assignedTo, dateFrom, dateTo, origin]);
  const rfisQuery = useQuery({
    queryKey: ['rfis', projectId, view, status, discipline, costImpactLevel, timeImpactLevel, assignedTo, dateFrom, dateTo, origin, page],
    queryFn: () => listRfis(projectId!, {
      page, perPage: 100,
      view,
      status: status || undefined,
      discipline: discipline || undefined,
      costImpactLevel: costImpactLevel || undefined,
      timeImpactLevel: timeImpactLevel || undefined,
      assignedTo: assignedTo || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      origin: origin || undefined,
    }),
    enabled: Boolean(projectId),
  });

  const [drawingActionError, setDrawingActionError] = useState('');

  function invalidateDrawingViews() {
    queryClient.invalidateQueries({ queryKey: ['rfis', projectId] });
    queryClient.invalidateQueries({ queryKey: ['report-kpis', projectId] });
  }

  // Lets the Drawing/Model Updated status itself be set right from the
  // list, not just the Applied/Sent-to-Site follow-up toggles; same PATCH
  // endpoint the RFI detail form/edit view already uses for this field.
  const updateDrawingLevelMutation = useMutation({
    mutationFn: ({ rfiId, level }: { rfiId: string; level: RfiImpactLevel }) =>
      updateRfi(projectId!, rfiId, { drawingImpactLevel: level }),
    onSuccess: invalidateDrawingViews,
    onError: (err) => setDrawingActionError(apiErrorMessage(err)),
  });

  const toggleDrawingAppliedMutation = useMutation({
    mutationFn: ({ rfiId, applied }: { rfiId: string; applied: boolean }) =>
      applied ? markRfiDrawingNotApplied(projectId!, rfiId) : markRfiDrawingApplied(projectId!, rfiId),
    onSuccess: invalidateDrawingViews,
    onError: (err) => setDrawingActionError(apiErrorMessage(err)),
  });

  const toggleDrawingSentToSiteMutation = useMutation({
    mutationFn: ({ rfiId, sent }: { rfiId: string; sent: boolean }) =>
      sent ? markRfiDrawingNotSentToSite(projectId!, rfiId) : markRfiDrawingSentToSite(projectId!, rfiId),
    onSuccess: invalidateDrawingViews,
    onError: (err) => setDrawingActionError(apiErrorMessage(err)),
  });

  const remindDrawingMutation = useMutation({
    mutationFn: (rfiId: string) => remindRfiDrawingUpdate(projectId!, rfiId),
    onError: (err) => setDrawingActionError(apiErrorMessage(err)),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteRfis(projectId!, [...selectedIds]),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rfis', projectId] });
      queryClient.invalidateQueries({ queryKey: ['rfi-summary', projectId] });
      setSelectedIds(new Set());
    },
  });

  if (!projectId) return null;

  const rfiRows = rfisQuery.data?.data ?? [];
  const allSelected = rfiRows.length > 0 && selectedIds.size === rfiRows.length;

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="RFI registers" tabs={rfiTabs(projectId ?? '')} />}
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title={view === 'main' ? "Main Contractor's RFIs" : "Subcontractor's RFIs"}
        actions={
          readOnly ? (
            <span className="badge bg-base-700 text-ink-500">Read-only</span>
          ) : (
            <>
              {view === 'main' && (
                <AnimatedButton animation={aUpload} onClick={() => setUploadOpen(true)} className="btn-secondary">
                  Upload RFI
                </AnimatedButton>
              )}
              <AnimatedButton animation={aPlus} onClick={() => setCreateOpen(true)} className="btn-primary">
                New RFI
              </AnimatedButton>
            </>
          )
        }
      />

      <div className="p-4 sm:p-6 space-y-4">
        <div className="filter-bar">
          <Listbox aria-label="Status" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(['open', 'answered', 'closed', 'void'] as const).map((s) => (
              <option key={s} value={s}>{RFI_STATUS_LABELS[s]}</option>
            ))}
          </Listbox>

          <Listbox aria-label="Discipline" className="field-input w-auto" value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
            <option value="">All disciplines</option>
            {RFI_DISCIPLINES.map((d) => (
              <option key={d} value={d}>{RFI_DISCIPLINE_LABELS[d]}</option>
            ))}
          </Listbox>

          <Listbox aria-label="Cost impact level" className="field-input w-auto" value={costImpactLevel} onChange={(e) => setCostImpactLevel(e.target.value)}>
            <option value="">Any cost impact</option>
            {RFI_IMPACT_LEVELS.map((l) => (
              <option key={l} value={l}>{RFI_IMPACT_LEVEL_LABELS[l]}</option>
            ))}
          </Listbox>

          <Listbox aria-label="Time impact level" className="field-input w-auto" value={timeImpactLevel} onChange={(e) => setTimeImpactLevel(e.target.value)}>
            <option value="">Any time impact</option>
            {RFI_IMPACT_LEVELS.map((l) => (
              <option key={l} value={l}>{RFI_IMPACT_LEVEL_LABELS[l]}</option>
            ))}
          </Listbox>

          <Listbox aria-label="Assigned to" className="field-input w-auto" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">Anyone assigned</option>
            {(membersQuery.data ?? []).map((m) => (
              <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
            ))}
          </Listbox>

          {view === 'main' && (
            <Listbox aria-label="Origin" className="field-input w-auto" value={origin} onChange={(e) => setOrigin(e.target.value)}>
              <option value="">Any origin</option>
              {RFI_ORIGINS.map((o) => (
                <option key={o} value={o}>{RFI_ORIGIN_LABELS[o]}</option>
              ))}
            </Listbox>
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="date"
              className="field-input w-auto"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="Created from"
            />
            <span className="text-ink-500 text-xs">to</span>
            <input
              type="date"
              className="field-input w-auto"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Created to"
            />
          </div>

          {summaryQuery.data && (
            <div className="flex gap-4 text-xs tabular-nums text-ink-500 ml-auto">
              <span>{summaryQuery.data.total} total</span>
              <span>{summaryQuery.data.open} open</span>
              <span className={summaryQuery.data.overdue > 0 ? 'text-danger' : ''}>{summaryQuery.data.overdue} overdue</span>
            </div>
          )}
        </div>

        {!readOnly && canDelete && selectedIds.size > 0 && (
          <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
            <span className="text-sm font-medium">{selectedIds.size} selected</span>
            <AnimatedButton
              animation={aTrash}
              interaction="hover"
              onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} RFI(s)? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
              disabled={bulkDeleteMutation.isPending}
              className="btn-danger !px-4 !py-2 text-sm ml-auto"
            >
              {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
            </AnimatedButton>
            {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
          </div>
        )}

        {drawingActionError && <p className="field-error">{drawingActionError}</p>}

        {rfisQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}

        {rfisQuery.data?.data.length === 0 && (
          <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
            {readOnly ? 'No RFIs yet.' : 'No RFIs yet. Raise one to ask a formal question that needs a documented answer.'}
          </div>
        )}

        {(rfisQuery.data?.data.length ?? 0) > 0 && (
          <>
          <div className="md:hidden">
            <RegisterList label="RFIs">
              {rfiRows.map((r) => {
                const overdue = isRfiOverdue(r.dueDate, r.status);
                const hasImpact = effectiveImpactLevel(r.costImpactLevel, r.costImpact) !== 'no' || effectiveImpactLevel(r.timeImpactLevel, r.timeImpact) !== 'no';
                const label = RFI_WORKFLOW_STATUS_LABELS[r.status];
                return (
                  <RegisterRow
                    key={r.id}
                    code={shortStatusCode(label)} codeLabel={label} tone={RFI_WORKFLOW_STATUS_TONE[r.status]}
                    number={r.rfiNumber ?? '—'} title={r.subject}
                    meta={{ top: overdue ? 'Overdue' : r.dueDate ? `Due ${registerDate(r.dueDate)}` : undefined, bottom: r.discipline ? RFI_DISCIPLINE_LABELS[r.discipline] : undefined }}
                    flagged={hasImpact || overdue}
                    onOpen={() => navigate(`/projects/${projectId}/rfis/${r.id}`)}
                    selection={!readOnly && canDelete ? { checked: selectedIds.has(r.id), label: `Select ${r.rfiNumber ?? r.subject}`, onToggle: () => setSelectedIds((prev) => { const next = new Set(prev); if (next.has(r.id)) next.delete(r.id); else next.add(r.id); return next; }) } : undefined}
                  />
                );
              })}
            </RegisterList>
          </div>
          <div className="hidden md:block panel tick-frame overflow-x-auto" tabIndex={0}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                  {!readOnly && canDelete && (
                    <th className="px-4 py-2 font-medium w-8">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={() => setSelectedIds(allSelected ? new Set() : new Set(rfiRows.map((r) => r.id)))}
                      />
                    </th>
                  )}
                  <th className="px-4 py-2 font-medium">Number</th>
                  <th className="px-4 py-2 font-medium">Subject</th>
                  <th className="px-4 py-2 font-medium">Discipline</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Priority</th>
                  <th className="px-4 py-2 font-medium">Cost impact</th>
                  <th className="px-4 py-2 font-medium">Time impact</th>
                  <th className="px-4 py-2 font-medium">Drawing/model updated</th>
                  <th className="px-4 py-2 font-medium">Sent to site</th>
                  <th className="px-4 py-2 font-medium">Assignee</th>
                  <th className="px-4 py-2 font-medium">Due</th>
                  <th className="px-4 py-2 font-medium">Aging</th>
                  <th className="px-4 py-2 font-medium">Notice</th>
                </tr>
              </thead>
              <tbody>
                {rfiRows.map((r) => {
                  const overdue = isRfiOverdue(r.dueDate, r.status);
                  // getDeadlineTimer is typed for IssueStatus, but its only status-aware
                  // branch is a plain string check against 'closed'/'void'; both of
                  // which are also legal RfiWorkflowStatus values, so this is
                  // functionally correct at runtime; same cast RfiDetailPage already
                  // uses for its own Aging badge.
                  const aging = getDeadlineTimer(r.dueDate, r.status as never);
                  const costImpacting = effectiveImpactLevel(r.costImpactLevel, r.costImpact) !== 'no';
                  const timeImpacting = effectiveImpactLevel(r.timeImpactLevel, r.timeImpact) !== 'no';
                  const hasImpact = costImpacting || timeImpacting;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => navigate(`/projects/${projectId}/rfis/${r.id}`)}
                      className={`border-b border-base-700/60 last:border-0 hover:bg-base-700 cursor-pointer ${hasImpact ? 'border-l-2 border-l-warn bg-warn/5' : ''}`}
                    >
                      {!readOnly && canDelete && (
                        <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(r.id)}
                            onChange={() => setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(r.id)) next.delete(r.id); else next.add(r.id);
                              return next;
                            })}
                          />
                        </td>
                      )}
                      <td className="px-4 py-2 font-mono text-xs text-ink-500">{r.rfiNumber ?? '—'}</td>
                      <td className="px-4 py-2">{r.subject}</td>
                      <td className="px-4 py-2 text-ink-300">{r.discipline ? RFI_DISCIPLINE_LABELS[r.discipline] : '—'}</td>
                      <td className="px-4 py-2"><StatusBadge tone={RFI_WORKFLOW_STATUS_TONE[r.status]} label={RFI_WORKFLOW_STATUS_LABELS[r.status]} /></td>
                      <td className="px-4 py-2"><StatusBadge tone={RFI_PRIORITY_TONE[r.priority]} label={RFI_PRIORITY_LABELS[r.priority]} /></td>
                      <td className="px-4 py-2">
                        {costImpacting ? (
                          <span className={COST_IMPACT_BADGE_CLASS}>Cost</span>
                        ) : (
                          <span className="text-ink-300">{RFI_IMPACT_LEVEL_LABELS[effectiveImpactLevel(r.costImpactLevel, r.costImpact)]}</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {timeImpacting ? (
                          <span className={TIME_IMPACT_BADGE_CLASS}>⏱ Time</span>
                        ) : (
                          <span className="text-ink-300">{RFI_IMPACT_LEVEL_LABELS[effectiveImpactLevel(r.timeImpactLevel, r.timeImpact)]}</span>
                        )}
                      </td>
                      <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-2 flex-wrap">
                          {/* Editable right from the list, not just the RFI
                              form; same PATCH the detail page's own edit
                              view already sends for this field. */}
                          <Listbox aria-label="Drawing impact"
                            value={r.drawingImpactLevel ?? 'no'}
                            onChange={(e) => updateDrawingLevelMutation.mutate({ rfiId: r.id, level: e.target.value as RfiImpactLevel })}
                            disabled={updateDrawingLevelMutation.isPending || readOnly}
                            title={DRAWING_UPDATE_STATUS_LABELS[r.drawingImpactLevel ?? 'no']}
                            className={`field-input w-auto !py-2 !text-xs ${(r.drawingImpactLevel ?? 'no') === 'no' ? '!text-ink-300' : '!border-warn/40 !text-warn'}`}
                          >
                            {RFI_IMPACT_LEVELS.map((l) => (
                              <option key={l} value={l}>{DRAWING_UPDATE_STATUS_LABELS[l]}</option>
                            ))}
                          </Listbox>
                          {(r.drawingImpactLevel ?? 'no') !== 'no' && (
                            <>
                              <button
                                type="button"
                                onClick={() => toggleDrawingAppliedMutation.mutate({ rfiId: r.id, applied: Boolean(r.drawingUpdateApplied) })}
                                disabled={toggleDrawingAppliedMutation.isPending || readOnly}
                                className={r.drawingUpdateApplied ? 'text-ok text-xs underline' : 'text-blueprint hover:text-blueprint-hover text-xs underline'}
                              >
                                {r.drawingUpdateApplied ? 'Applied' : 'Not applied'}
                              </button>
                              {!r.drawingUpdateApplied && (
                                <button
                                  type="button"
                                  onClick={() => remindDrawingMutation.mutate(r.id)}
                                  disabled={remindDrawingMutation.isPending || readOnly}
                                  className="text-ink-500 hover:text-ink-300 text-xs underline"
                                >
                                  Remind
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                        {(r.drawingImpactLevel ?? 'no') === 'no' ? (
                          <span className="text-ink-500">None</span>
                        ) : (
                          <Listbox aria-label="Drawing update sent to site"
                            value={r.drawingUpdateSentToSite ? 'yes' : 'no'}
                            onChange={() => toggleDrawingSentToSiteMutation.mutate({ rfiId: r.id, sent: Boolean(r.drawingUpdateSentToSite) })}
                            disabled={toggleDrawingSentToSiteMutation.isPending || readOnly}
                            className={`field-input w-auto !py-2 !text-xs ${r.drawingUpdateSentToSite ? '!border-ok/40 !text-ok' : '!text-ink-300'}`}
                          >
                            <option value="no">Not sent</option>
                            <option value="yes">Sent</option>
                          </Listbox>
                        )}
                      </td>
                      <td className="px-4 py-2 text-ink-300">{r.assignedToName ?? 'Unassigned'}</td>
                      <td className={`px-4 py-2 ${overdue ? 'text-danger' : 'text-ink-300'}`}>{formatDate(r.dueDate)}</td>
                      <td className="px-4 py-2"><span className={`badge ${TIMER_BADGE_CLASS[aging.state]}`}>{aging.label}</span></td>
                      <td className="px-4 py-2">
                        {!hasImpact ? (
                          <span className="text-ink-500">None</span>
                        ) : r.noticeLetterStatus === 'shared' ? (
                          <span className="inline-flex items-center gap-2 text-ok text-xs" title={`Shared ${formatDate(r.noticeLetterSharedAt)}`}>
                            <CheckIcon /> {formatDate(r.noticeLetterSharedAt)}
                          </span>
                        ) : readOnly ? (
                          <span className="text-ink-500">None</span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setLetterRfi(r); }}
                            className="text-blueprint hover:text-blueprint-hover text-xs underline"
                          >
                            {r.noticeLetterStatus === 'draft' ? 'Edit letter' : 'Create letter'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
        {rfisQuery.data?.meta && (
          <div className="mt-4">
            <Pagination page={page} pageSize={rfisQuery.data.meta.perPage} total={rfisQuery.data.meta.total} onPageChange={setPage} />
          </div>
        )}
      </div>

      <RfiFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        projectId={projectId}
        members={membersQuery.data ?? []}
        raisedByOrganizationSlot={view === 'subcontractor' ? 'subcontractor' : undefined}
      />
      <UploadRfiModal open={uploadOpen} onClose={() => setUploadOpen(false)} projectId={projectId} />
      <RfiNoticeLetterModal
        open={Boolean(letterRfi)}
        onClose={() => setLetterRfi(null)}
        projectId={projectId}
        rfi={letterRfi}
        project={projectQuery.data}
        members={membersQuery.data ?? []}
      />
    </>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
