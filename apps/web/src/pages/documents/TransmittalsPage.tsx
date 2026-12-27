import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { usePage } from '../../lib/hooks/use-page';
import { TransmittalFormModal } from '../../components/transmittals/TransmittalFormModal';
import { TransmittalDetailModal } from '../../components/transmittals/TransmittalDetailModal';
import { listTransmittals, getTransmittalSummary, bulkDeleteTransmittals, type TransmittalListItem } from '../../lib/api/transmittals.api';
import { getProject } from '../../lib/api/projects.api';
import { RegisterRow, registerDate, shortStatusCode } from '../../components/ui/Register';
import { DataGrid, type DataGridColumn } from '../../components/ui/DataGrid';
import {
  TRANSMITTAL_STATUSES, TRANSMITTAL_STATUS_LABELS, TRANSMITTAL_STATUS_BADGE_CLASS,
  TRANSMITTAL_PURPOSE_LABELS, formatDate,
} from '../../lib/constants/transmittal-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../../components/ui/Listbox';
import { projectKeys, transmittalKeys } from '../../lib/query-keys';

export default function TransmittalsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const summaryQuery = useQuery({
    queryKey: transmittalKeys.summary(projectId),
    queryFn: () => getTransmittalSummary(projectId!),
    enabled: Boolean(projectId),
  });

  const [page, setPage] = usePage(['transmittals', projectId, status]);
  const transmittalsQuery = useQuery({
    queryKey: transmittalKeys.list(projectId, status, page),
    queryFn: () => listTransmittals(projectId!, { page, perPage: 100, status: status || undefined }),
    enabled: Boolean(projectId),
  });

  // Derived from the live query result (not a click-time snapshot) so the
  // detail modal reflects a status change immediately instead of showing
  // stale data until it's closed and reopened.
  const selected = selectedId ? (transmittalsQuery.data?.data ?? []).find((t) => t.id === selectedId) ?? null : null;

  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteTransmittals(projectId!, [...selectedIds]),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: transmittalKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: transmittalKeys.summary(projectId) });
      setSelectedIds(new Set());
    },
  });

  if (!projectId) return null;

  const transmittalRows = transmittalsQuery.data?.data ?? [];

  const transmittalColumns: DataGridColumn<TransmittalListItem>[] = [
    { id: 'number', header: 'Number', size: 170, hideable: false, value: (t) => t.transmittalNumber, className: 'font-mono text-xs font-semibold text-ink-100 whitespace-nowrap text-ellipsis' },
    { id: 'subject', header: 'Subject', size: 320, minSize: 160, hideable: false, value: (t) => t.subject, className: 'text-ink-100' },
    { id: 'recipient', header: 'Recipient', size: 220, value: (t) => `${t.recipientName ?? ''}${t.recipientCompany ? ` (${t.recipientCompany})` : ''}`, className: 'text-ink-300' },
    { id: 'purpose', header: 'Purpose', size: 150, value: (t) => TRANSMITTAL_PURPOSE_LABELS[t.purpose], className: 'text-ink-300' },
    {
      id: 'status', header: 'Status', size: 140, value: (t) => TRANSMITTAL_STATUS_LABELS[t.status],
      cell: (t) => <span className={`badge ${TRANSMITTAL_STATUS_BADGE_CLASS[t.status]}`}>{TRANSMITTAL_STATUS_LABELS[t.status]}</span>,
    },
    { id: 'sent', header: 'Sent', size: 140, value: (t) => t.sentDate?.slice(0, 10), cell: (t) => <span className="text-ink-300">{formatDate(t.sentDate)}</span> },
  ];

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title="Transmittals"
        actions={
          <button onClick={() => setCreateOpen(true)} className="btn-primary">
            + New transmittal
          </button>
        }
      />

      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-4 flex-wrap">
          <Listbox aria-label="Status" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {TRANSMITTAL_STATUSES.map((s) => (
              <option key={s} value={s}>{TRANSMITTAL_STATUS_LABELS[s]}</option>
            ))}
          </Listbox>

          {summaryQuery.data && (
            <div className="flex gap-4 text-xs tabular-nums text-ink-500 ml-auto">
              <span>{summaryQuery.data.total} total</span>
              <span>{summaryQuery.data.draft} draft</span>
              <span>{summaryQuery.data.sent} sent</span>
              <span>{summaryQuery.data.acknowledged} acknowledged</span>
            </div>
          )}
        </div>

        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
            <span className="text-sm font-medium">{selectedIds.size} selected</span>
            <AnimatedButton animation={aTrash} interaction="hover"
              onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} transmittal(s)? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
              disabled={bulkDeleteMutation.isPending}
              className="btn-danger !px-4 !py-2 text-sm ml-auto"
            >
              {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
            </AnimatedButton>
            {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
          </div>
        )}

        {transmittalsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}

        {transmittalsQuery.data?.data.length === 0 && (
          <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
            No transmittals yet. Log a set of drawings or documents being sent out.
          </div>
        )}

        {(transmittalsQuery.data?.data.length ?? 0) > 0 && (
          <DataGrid<TransmittalListItem>
            id="transmittals"
            label="Transmittals"
            rows={transmittalRows}
            getRowId={(t) => t.id}
            onRowClick={(t) => setSelectedId(t.id)}
            selection={{ selectedIds, onChange: setSelectedIds }}
            exportFileName={`${projectQuery.data?.code ?? projectQuery.data?.name ?? 'project'}-transmittals`}
            searchPlaceholder="Search number, subject, recipient…"
            columns={transmittalColumns}
            mobileRow={(t, { selected: checked, toggle }) => (
              <RegisterRow
                code={shortStatusCode(TRANSMITTAL_STATUS_LABELS[t.status])} codeLabel={TRANSMITTAL_STATUS_LABELS[t.status]} codeClass={TRANSMITTAL_STATUS_BADGE_CLASS[t.status]}
                number={t.transmittalNumber ?? '—'} title={t.subject}
                meta={{ top: registerDate(t.sentDate) || undefined, bottom: t.recipientCompany ?? t.recipientName ?? undefined }}
                onOpen={() => setSelectedId(t.id)}
                selection={{ checked, label: `Select ${t.transmittalNumber ?? t.subject}`, onToggle: toggle }}
              />
            )}
          />
        )}
        {transmittalsQuery.data?.meta && (
          <div className="mt-4">
            <Pagination page={page} pageSize={transmittalsQuery.data.meta.perPage} total={transmittalsQuery.data.meta.total} onPageChange={setPage} />
          </div>
        )}
      </div>

      <TransmittalFormModal open={createOpen} onClose={() => setCreateOpen(false)} projectId={projectId} />
      <TransmittalDetailModal open={Boolean(selected)} onClose={() => setSelectedId(null)} projectId={projectId} transmittal={selected} />
    </>
  );
}
