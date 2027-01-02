import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aUpload from 'react-useanimations/lib/upload';
import aPlus from 'react-useanimations/lib/plusCircle';
import aTrash from 'react-useanimations/lib/trash2';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  RFI_DISCIPLINES, RFI_DISCIPLINE_LABELS, RFI_IMPACT_LEVELS, RFI_IMPACT_LEVEL_LABELS, DRAWING_UPDATE_STATUS_LABELS,
  RFI_ORIGINS, RFI_ORIGIN_LABELS, RFI_WORKFLOW_STATUSES,
  type RfiImpactLevel,
} from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { usePage } from '../../lib/hooks/use-page';
import { RfiFormModal } from '../../components/rfis/RfiFormModal';
import { RfiNoticeLetterModal } from '../../components/rfis/RfiNoticeLetterModal';
import { UploadRfiModal } from '../../components/rfis/UploadRfiModal';
import { RegisterRow, registerDate, shortStatusCode } from '../../components/ui/Register';
import { DataGrid, type DataGridColumn } from '../../components/ui/DataGrid';
import { PageTabs, rfiTabs } from '../../components/layout/PageTabs';
import {
  listRfis, getRfiSummary, updateRfi, markRfiDrawingApplied, markRfiDrawingNotApplied,
  markRfiDrawingSentToSite, markRfiDrawingNotSentToSite, remindRfiDrawingUpdate, bulkDeleteRfis,
  type RfiListItem,
} from '../../lib/api/rfis.api';
import { getProject, getMembers } from '../../lib/api/projects.api';
import {
  RFI_WORKFLOW_STATUS_LABELS,
  RFI_PRIORITY_LABELS, isRfiOverdue, getRfiDeadlineTimer, formatDate,
} from '../../lib/constants/rfi-constants';
import { TIMER_BADGE_CLASS } from '../../lib/constants/issue-constants';
import { RFI_WORKFLOW_STATUS_TONE, RFI_PRIORITY_TONE } from '../../lib/status-tone';
import { StatusBadge } from '../../components/ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { Listbox } from '../../components/ui/Listbox';
import { CheckIcon } from '../../components/ui/icons';
import { projectKeys, rfiKeys, reportKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

// Warning-colored badge classes for the Cost/Time impact columns; uses
// this codebase's `warn` token, same as RFI_WORKFLOW_STATUS_BADGE_CLASS's
// own under_review entry (bg-warn/15 text-warn), per the ticket's explicit
// "warning-colored" call-out.
const COST_IMPACT_BADGE_CLASS = 'badge bg-warn/15 text-warn';
const TIME_IMPACT_BADGE_CLASS = 'badge bg-warn/15 text-warn';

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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [origin, setOrigin] = useState('');
  const activeFilters = [status, discipline, costImpactLevel, timeImpactLevel, assignedTo, view === 'main' ? origin : '', dateFrom, dateTo].filter(Boolean).length;
  // ?new=1 opens the form straight away.
  const [newParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(newParams.get('new') === '1');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [letterRfi, setLetterRfi] = useState<RfiListItem | null>(null);

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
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
  const can = useProjectAccess(projectId);
  const canDelete = can.rfisDelete;
  const canWriteLetters = can.rfisLetter;
  const [combine, setCombine] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const summaryQuery = useQuery({
    queryKey: rfiKeys.summary(projectId, view),
    queryFn: () => getRfiSummary(projectId!, view),
    enabled: Boolean(projectId),
  });

  const [page, setPage] = usePage(['rfis', projectId, view, status, discipline, costImpactLevel, timeImpactLevel, assignedTo, dateFrom, dateTo, origin]);
  const rfisQuery = useQuery({
    queryKey: rfiKeys.list(projectId, view, status, discipline, costImpactLevel, timeImpactLevel, assignedTo, dateFrom, dateTo, origin, page),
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
    queryClient.invalidateQueries({ queryKey: rfiKeys.all(projectId) });
    queryClient.invalidateQueries({ queryKey: reportKeys.kpis(projectId) });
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
      queryClient.invalidateQueries({ queryKey: rfiKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: rfiKeys.summary(projectId) });
      setSelectedIds(new Set());
    },
  });

  if (!projectId) return null;

  const rfiRows = rfisQuery.data?.data ?? [];

  // The desktop grid's columns. Number and subject always show; the rest
  // can be hidden under Columns. The drawing-update and notice cells keep
  // their own controls, so a tap there doesn't open the RFI.
  const rfiColumns: DataGridColumn<RfiListItem>[] = [
    { id: 'number', header: 'Number', size: 170, hideable: false, value: (r) => r.rfiNumber, className: 'font-mono text-xs font-semibold text-ink-100 whitespace-nowrap text-ellipsis' },
    { id: 'subject', header: 'Subject', size: 320, minSize: 160, hideable: false, value: (r) => r.subject, className: 'font-medium text-ink-100' },
    { id: 'discipline', header: 'Discipline', size: 140, value: (r) => (r.discipline ? RFI_DISCIPLINE_LABELS[r.discipline] : ''), className: 'text-ink-300' },
    {
      id: 'status', header: 'Status', size: 200, value: (r) => RFI_WORKFLOW_STATUS_LABELS[r.status],
      cell: (r) => <StatusBadge tone={RFI_WORKFLOW_STATUS_TONE[r.status]} label={RFI_WORKFLOW_STATUS_LABELS[r.status]} />,
    },
    {
      id: 'priority', header: 'Priority', size: 120, value: (r) => RFI_PRIORITY_LABELS[r.priority],
      cell: (r) => <StatusBadge tone={RFI_PRIORITY_TONE[r.priority]} label={RFI_PRIORITY_LABELS[r.priority]} />,
    },
    {
      id: 'impact', header: 'Impact', size: 140,
      value: (r) => [r.costImpactLevel !== 'no' ? 'Cost' : '', r.timeImpactLevel !== 'no' ? 'Time' : ''].filter(Boolean).join(' + ') || 'None',
      cell: (r) => {
        const costImpacting = r.costImpactLevel !== 'no';
        const timeImpacting = r.timeImpactLevel !== 'no';
        return costImpacting || timeImpacting ? (
          <span className="inline-flex items-center gap-2 flex-wrap">
            {costImpacting && <span className={COST_IMPACT_BADGE_CLASS}>Cost</span>}
            {timeImpacting && <span className={TIME_IMPACT_BADGE_CLASS}>⏱ Time</span>}
          </span>
        ) : <span className="text-ink-500">None</span>;
      },
    },
    {
      id: 'drawingUpdate', header: 'Drawing update', size: 260, interactive: true,
      value: (r) => DRAWING_UPDATE_STATUS_LABELS[r.drawingImpactLevel ?? 'no'] + ((r.drawingImpactLevel ?? 'no') !== 'no' ? (r.drawingUpdateApplied ? ' (applied)' : ' (not applied)') : ''),
      cell: (r) => (
        <div className="flex items-center gap-2 flex-wrap">
          {/* Editable right from the list, not just the RFI form; same
              PATCH the detail page's own edit view already sends. */}
          <Listbox aria-label="Drawing impact"
            value={r.drawingImpactLevel ?? 'no'}
            onChange={(e) => updateDrawingLevelMutation.mutate({ rfiId: r.id, level: e.target.value as RfiImpactLevel })}
            disabled={updateDrawingLevelMutation.isPending || readOnly || !can.rfisEdit}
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
                disabled={toggleDrawingAppliedMutation.isPending || readOnly || !can.rfisEdit}
                className={r.drawingUpdateApplied ? 'text-ok text-xs underline' : 'text-blueprint hover:text-blueprint-hover text-xs underline'}
              >
                {r.drawingUpdateApplied ? 'Applied' : 'Not applied'}
              </button>
              {!r.drawingUpdateApplied && can.rfisRemind && (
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
      ),
    },
    {
      id: 'sentToSite', header: 'Sent to site', size: 140, interactive: true,
      value: (r) => ((r.drawingImpactLevel ?? 'no') === 'no' ? 'None' : r.drawingUpdateSentToSite ? 'Sent' : 'Not sent'),
      cell: (r) => ((r.drawingImpactLevel ?? 'no') === 'no' ? (
        <span className="text-ink-500">None</span>
      ) : (
        <Listbox aria-label="Drawing update sent to site"
          value={r.drawingUpdateSentToSite ? 'yes' : 'no'}
          onChange={() => toggleDrawingSentToSiteMutation.mutate({ rfiId: r.id, sent: Boolean(r.drawingUpdateSentToSite) })}
          disabled={toggleDrawingSentToSiteMutation.isPending || readOnly || !can.rfisEdit}
          className={`field-input w-auto !py-2 !text-xs ${r.drawingUpdateSentToSite ? '!border-ok/40 !text-ok' : '!text-ink-300'}`}
        >
          <option value="no">Not sent</option>
          <option value="yes">Sent</option>
        </Listbox>
      )),
    },
    { id: 'assignee', header: 'Assignee', size: 160, value: (r) => r.assignedToName ?? 'Unassigned', className: 'text-ink-300' },
    {
      id: 'due', header: 'Due', size: 140, value: (r) => r.dueDate?.slice(0, 10),
      cell: (r) => <span className={isRfiOverdue(r.dueDate, r.status) ? 'text-danger' : 'text-ink-300'}>{formatDate(r.dueDate)}</span>,
    },
    {
      id: 'aging', header: 'Aging', size: 130,
      value: (r) => getRfiDeadlineTimer(r.dueDate, r.status).label,
      cell: (r) => {
        const aging = getRfiDeadlineTimer(r.dueDate, r.status);
        return <span className={`badge ${TIMER_BADGE_CLASS[aging.state]}`}>{aging.label}</span>;
      },
    },
    {
      id: 'notice', header: 'Notice', size: 140, interactive: true,
      value: (r) => (r.costImpactLevel === 'no' && r.timeImpactLevel === 'no' ? 'None' : r.noticeLetterStatus === 'shared' ? `Shared ${formatDate(r.noticeLetterSharedAt)}` : r.noticeLetterStatus === 'draft' ? 'Draft' : 'Not started'),
      cell: (r) => {
        const hasImpact = r.costImpactLevel !== 'no' || r.timeImpactLevel !== 'no';
        if (!hasImpact) return <span className="text-ink-500">None</span>;
        const writer = !readOnly && canWriteLetters;
        if (r.noticeLetterStatus === 'shared') {
          return (
            <span className="inline-flex items-center gap-2 text-ok text-xs" title={`Shared ${formatDate(r.noticeLetterSharedAt)}`}>
              <CheckIcon className="w-3.5 h-3.5" strokeWidth={2.5} /> {formatDate(r.noticeLetterSharedAt)}
              {writer && <button type="button" onClick={() => setLetterRfi(r)} className="text-blueprint underline">Open</button>}
            </span>
          );
        }
        if (!writer) return <span className="text-ink-500">{r.noticeLetterStatus === 'draft' ? 'Draft' : 'None'}</span>;
        return (
          <button type="button" onClick={() => setLetterRfi(r)} className="text-blueprint hover:text-blueprint-hover text-xs underline">
            {r.noticeLetterStatus === 'draft' ? 'Edit letter' : 'Create letter'}
          </button>
        );
      },
    },
  ];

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
              {can.rfisCreate && (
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
              )}
            </>
          )
        }
      />

      <div className="p-4 sm:p-6 space-y-4">
        <div className="filter-bar">
          {/* On a phone the filters fold behind one button, so the register starts on the first screen. */}
          <button type="button" className="btn-secondary md:hidden" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}>
            Filters{activeFilters > 0 ? ` (${activeFilters})` : ''}
          </button>
          <div className={filtersOpen ? 'contents' : 'hidden md:contents'}>
          <Listbox aria-label="Status" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {RFI_WORKFLOW_STATUSES.map((s) => (
              <option key={s} value={s}>{RFI_WORKFLOW_STATUS_LABELS[s]}</option>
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
              aria-label="Created from"
            />
            <span className="text-ink-500 text-xs">to</span>
            <input
              type="date"
              className="field-input w-auto"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Created to"
              aria-label="Created to"
            />
          </div>
          </div>

          {summaryQuery.data && (
            <div className="flex gap-4 text-xs tabular-nums text-ink-500 ml-auto">
              <span>{summaryQuery.data.total} total</span>
              <span>{summaryQuery.data.open} open</span>
              <span className={summaryQuery.data.overdue > 0 ? 'text-danger' : ''}>{summaryQuery.data.overdue} overdue</span>
            </div>
          )}
        </div>

        {!readOnly && canWriteLetters && selectedIds.size > 0 && (
          <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
            <span className="text-sm font-medium">{selectedIds.size} selected</span>
            {canWriteLetters && (() => {
              const eligible = rfiRows.filter((r) => selectedIds.has(r.id) && !r.noticeLetterStatus && (r.costImpactLevel !== 'no' || r.timeImpactLevel !== 'no'));
              return (
                <button type="button" className="btn-secondary !px-4 !py-2 text-sm" disabled={eligible.length === 0}
                  title={eligible.length === 0 ? 'Tick RFIs with a cost or time impact and no letter yet' : undefined}
                  onClick={() => { setCombine(true); setLetterRfi(eligible[0]); }}>
                  Create notice letter ({eligible.length})
                </button>
              );
            })()}
            {canDelete && (
            <AnimatedButton
              animation={aTrash}
              interaction="hover"
              onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} RFI(s)? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
              disabled={bulkDeleteMutation.isPending}
              className="btn-danger !px-4 !py-2 text-sm ml-auto"
            >
              {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
            </AnimatedButton>
            )}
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
          <DataGrid<RfiListItem>
            id={`rfis-${view}`}
            label="RFIs"
            rows={rfiRows}
            getRowId={(r) => r.id}
            onRowClick={(r) => navigate(`/projects/${projectId}/rfis/${r.id}`)}
            rowFlagged={(r) => r.costImpactLevel !== 'no' || r.timeImpactLevel !== 'no' || isRfiOverdue(r.dueDate, r.status)}
            selection={!readOnly && canWriteLetters ? { selectedIds, onChange: setSelectedIds } : undefined}
            exportFileName={`${projectQuery.data?.code ?? projectQuery.data?.name ?? 'project'}-rfis`}
            searchPlaceholder="Search number, subject, assignee…"
            columns={rfiColumns}
            mobileRow={(r, { selected, toggle }) => {
              const overdue = isRfiOverdue(r.dueDate, r.status);
              const hasImpact = r.costImpactLevel !== 'no' || r.timeImpactLevel !== 'no';
              const label = RFI_WORKFLOW_STATUS_LABELS[r.status];
              return (
                <RegisterRow
                  code={shortStatusCode(label)} codeLabel={label} tone={RFI_WORKFLOW_STATUS_TONE[r.status]}
                  number={r.rfiNumber ?? '—'} title={r.subject}
                  meta={{ top: overdue ? 'Overdue' : r.dueDate ? `Due ${registerDate(r.dueDate)}` : undefined, bottom: r.discipline ? RFI_DISCIPLINE_LABELS[r.discipline] : undefined }}
                  badge={(
                    <span className="text-row-meta text-ink-500">
                      {[r.assignedToName ?? 'Unassigned', RFI_PRIORITY_LABELS[r.priority],
                        r.costImpactLevel !== 'no' ? 'Cost impact' : '', r.timeImpactLevel !== 'no' ? 'Time impact' : '',
                        r.noticeLetterStatus === 'shared' ? 'Letter shared' : r.noticeLetterStatus === 'draft' ? 'Letter draft' : ''].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  flagged={hasImpact || overdue}
                  onOpen={() => navigate(`/projects/${projectId}/rfis/${r.id}`)}
                  selection={!readOnly && canWriteLetters ? { checked: selected, label: `Select ${r.rfiNumber ?? r.subject}`, onToggle: toggle } : undefined}
                />
              );
            }}
          />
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
        onClose={() => { setLetterRfi(null); setCombine(false); }}
        projectId={projectId}
        rfi={letterRfi}
        otherRfis={combine ? rfiRows.filter((r) => selectedIds.has(r.id) && r.id !== letterRfi?.id && (r.costImpactLevel !== 'no' || r.timeImpactLevel !== 'no')) : undefined}
        project={projectQuery.data}
        members={membersQuery.data ?? []}
      />
    </>
  );
}

