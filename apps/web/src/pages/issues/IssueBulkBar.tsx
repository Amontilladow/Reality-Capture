import aDownload from 'react-useanimations/lib/download';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aTrash from 'react-useanimations/lib/trash2';
import type { Dispatch, SetStateAction } from 'react';
import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import { confirmDialog } from '../../store/confirm.store';
import { apiErrorMessage } from '../../lib/api/client';
import type { IssueBulkActions } from './useIssueBulkActions';

// The bulk-actions bar for the selected issues and the outcome of the last
// bulk action.
export function IssueBulkBar({ selectedIds, setSelectedIds, bulk }: {
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  bulk: IssueBulkActions;
}) {
  const {
    bulkCloseMutation, bulkDeleteMutation, bulkDownloading, bulkDownloadError, handleBulkDownloadPdf, handleBulkDownloadXls,
  } = bulk;
  return (
    <>
      {/* Bulk actions appear only once something is selected. */}
      {selectedIds.size > 0 && (
        <div className="panel flex flex-wrap items-center gap-2 px-4 py-2">
          <span className="text-sm font-medium text-ink-100 mr-2">{selectedIds.size} selected</span>
          <AnimatedButton
            animation={aDownload}
            onClick={handleBulkDownloadPdf}
            disabled={bulkDownloading === 'pdf'}
            className="btn-secondary"
            title="A ZIP with each selected issue as its own PDF"
          >
            {bulkDownloading === 'pdf' ? 'Preparing…' : 'Download PDFs'}
          </AnimatedButton>
          <AnimatedButton
            animation={aDownload}
            onClick={handleBulkDownloadXls}
            disabled={bulkDownloading === 'xls'}
            className="btn-secondary"
            title="A ZIP with each selected issue as its own Excel file"
          >
            {bulkDownloading === 'xls' ? 'Preparing…' : 'Download Excel files'}
          </AnimatedButton>
          <AnimatedButton
            animation={aCheckCircle}
            onClick={async () => { if (await confirmDialog(`Close ${selectedIds.size} issue(s)?`)) bulkCloseMutation.mutate(); }}
            disabled={bulkCloseMutation.isPending}
            className="btn-secondary"
          >
            {bulkCloseMutation.isPending ? 'Closing…' : 'Close issues'}
          </AnimatedButton>
          <AnimatedButton
            animation={aTrash}
            interaction="hover"
            onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} issue(s)? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
            disabled={bulkDeleteMutation.isPending}
            className="btn-danger"
          >
            {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete issues'}
          </AnimatedButton>
          <button onClick={() => setSelectedIds(new Set())} className="btn-ghost ml-auto">Clear selection</button>
        </div>
      )}
      {bulkDownloadError && <p className="field-error">{bulkDownloadError}</p>}
      {bulkCloseMutation.isError && <p className="field-error">{apiErrorMessage(bulkCloseMutation.error)}</p>}
      {bulkDeleteMutation.isError && <p className="field-error">{apiErrorMessage(bulkDeleteMutation.error)}</p>}
      {bulkDeleteMutation.isSuccess && (
        <p className="text-xs text-ok">
          Deleted {bulkDeleteMutation.data.deleted} issue(s).
          {bulkDeleteMutation.data.failed > 0 && <> {bulkDeleteMutation.data.failed} skipped (not yours to delete, or already gone).</>}
        </p>
      )}
      {bulkCloseMutation.isSuccess && (
        <p className="text-xs text-ok">
          Closed {bulkCloseMutation.data.closed} issue(s).
          {bulkCloseMutation.data.skipped > 0 && (
            <> {bulkCloseMutation.data.skipped} skipped. Only the issues you raised can be closed this way.</>
          )}
        </p>
      )}
    </>
  );
}
