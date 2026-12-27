import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { usePage } from '../../lib/hooks/use-page';
import { SubmittalFormModal } from '../../components/submittals/SubmittalFormModal';
import { SubmittalDetailModal } from '../../components/submittals/SubmittalDetailModal';
import {
  listSubmittals, getSubmittalSummary, bulkDeleteSubmittals, type SubmittalListItem,
} from '../../lib/api/submittals.api';
import { getProject, getMembers } from '../../lib/api/projects.api';
import { RegisterRow, registerDate, shortStatusCode } from '../../components/ui/Register';
import { DataGrid, type DataGridColumn } from '../../components/ui/DataGrid';
import {
  SUBMITTAL_STATUSES, SUBMITTAL_STATUS_LABELS, SUBMITTAL_STATUS_BADGE_CLASS,
  SUBMITTAL_PRIORITY_LABELS, SUBMITTAL_PRIORITY_BADGE_CLASS,
  isSubmittalOverdue, formatDate,
} from '../../lib/constants/submittal-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../../components/ui/Listbox';
import { projectKeys, submittalKeys } from '../../lib/query-keys';

export default function SubmittalsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<SubmittalListItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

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

  const summaryQuery = useQuery({
    queryKey: submittalKeys.summary(projectId),
    queryFn: () => getSubmittalSummary(projectId!),
    enabled: Boolean(projectId),
  });

  const [page, setPage] = usePage(['submittals', projectId, status]);
  const submittalsQuery = useQuery({
    queryKey: submittalKeys.list(projectId, status, page),
    queryFn: () => listSubmittals(projectId!, { page, perPage: 100, status: status || undefined }),
    enabled: Boolean(projectId),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteSubmittals(projectId!, [...selectedIds]),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: submittalKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: submittalKeys.summary(projectId) });
      setSelectedIds(new Set());
    },
  });

  if (!projectId) return null;

  const submittalRows = submittalsQuery.data?.data ?? [];

  const submittalColumns: DataGridColumn<SubmittalListItem>[] = [
    { id: 'number', header: 'Number', size: 200, hideable: false, value: (s) => s.submittalNumber, className: 'font-mono text-xs font-semibold text-ink-100 whitespace-nowrap text-ellipsis' },
    { id: 'title', header: 'Title', size: 280, minSize: 160, hideable: false, value: (s) => s.title, className: 'text-ink-100' },
    { id: 'spec', header: 'Spec', size: 130, value: (s) => s.specSection, className: 'text-ink-300' },
    {
      id: 'status', header: 'Status', size: 190, value: (s) => SUBMITTAL_STATUS_LABELS[s.status],
      cell: (s) => <span className={`badge ${SUBMITTAL_STATUS_BADGE_CLASS[s.status]}`}>{SUBMITTAL_STATUS_LABELS[s.status]}</span>,
    },
    {
      id: 'priority', header: 'Priority', size: 120, value: (s) => SUBMITTAL_PRIORITY_LABELS[s.priority],
      cell: (s) => <span className={`badge ${SUBMITTAL_PRIORITY_BADGE_CLASS[s.priority]}`}>{SUBMITTAL_PRIORITY_LABELS[s.priority]}</span>,
    },
    { id: 'reviewer', header: 'Reviewer', size: 170, value: (s) => s.assignedToName ?? 'Unassigned', className: 'text-ink-300' },
    {
      id: 'due', header: 'Due', size: 140, value: (s) => s.dueDate?.slice(0, 10),
      cell: (s) => <span className={isSubmittalOverdue(s.dueDate, s.status) ? 'text-danger' : 'text-ink-300'}>{formatDate(s.dueDate)}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title="Submittals"
        actions={
          <button onClick={() => setCreateOpen(true)} className="btn-primary">
            + New submittal
          </button>
        }
      />

      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-4 flex-wrap">
          <Listbox aria-label="Status" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {SUBMITTAL_STATUSES.map((s) => (
              <option key={s} value={s}>{SUBMITTAL_STATUS_LABELS[s]}</option>
            ))}
          </Listbox>

          {summaryQuery.data && (
            <div className="flex gap-4 text-xs tabular-nums text-ink-500 ml-auto">
              <span>{summaryQuery.data.total} total</span>
              <span>{summaryQuery.data.pending} pending</span>
              <span className={summaryQuery.data.overdue > 0 ? 'text-danger' : ''}>{summaryQuery.data.overdue} overdue</span>
            </div>
          )}
        </div>

        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
            <span className="text-sm font-medium">{selectedIds.size} selected</span>
            <AnimatedButton animation={aTrash} interaction="hover"
              onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} submittal(s)? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
              disabled={bulkDeleteMutation.isPending}
              className="btn-danger !px-4 !py-2 text-sm ml-auto"
            >
              {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
            </AnimatedButton>
            {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
          </div>
        )}

        {submittalsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}

        {submittalsQuery.data?.data.length === 0 && (
          <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
            No submittals yet. Log a shop drawing or product data submission for review.
          </div>
        )}

        {(submittalsQuery.data?.data.length ?? 0) > 0 && (
          <DataGrid<SubmittalListItem>
            id="submittals"
            label="Submittals"
            rows={submittalRows}
            getRowId={(s) => s.id}
            onRowClick={setSelected}
            rowFlagged={(s) => isSubmittalOverdue(s.dueDate, s.status)}
            selection={{ selectedIds, onChange: setSelectedIds }}
            exportFileName={`${projectQuery.data?.code ?? projectQuery.data?.name ?? 'project'}-submittals`}
            searchPlaceholder="Search number, title, spec, reviewer…"
            columns={submittalColumns}
            mobileRow={(s, { selected: checked, toggle }) => {
              const overdue = isSubmittalOverdue(s.dueDate, s.status);
              const label = SUBMITTAL_STATUS_LABELS[s.status];
              return (
                <RegisterRow
                  code={shortStatusCode(label)} codeLabel={label} codeClass={SUBMITTAL_STATUS_BADGE_CLASS[s.status]}
                  number={s.submittalNumber ?? '—'} title={s.title}
                  meta={{ top: overdue ? 'Overdue' : s.dueDate ? `Due ${registerDate(s.dueDate)}` : undefined, bottom: s.specSection ?? undefined }}
                  flagged={overdue}
                  onOpen={() => setSelected(s)}
                  selection={{ checked, label: `Select ${s.submittalNumber ?? s.title}`, onToggle: toggle }}
                />
              );
            }}
          />
        )}
        {submittalsQuery.data?.meta && (
          <div className="mt-4">
            <Pagination page={page} pageSize={submittalsQuery.data.meta.perPage} total={submittalsQuery.data.meta.total} onPageChange={setPage} />
          </div>
        )}
      </div>

      <SubmittalFormModal open={createOpen} onClose={() => setCreateOpen(false)} projectId={projectId} members={membersQuery.data ?? []} />
      <SubmittalDetailModal open={Boolean(selected)} onClose={() => setSelected(null)} projectId={projectId} submittal={selected} />
    </>
  );
}
