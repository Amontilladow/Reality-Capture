import { useState, type Dispatch, type SetStateAction } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { bulkCloseIssues, bulkDeleteIssues, bulkDownloadIssuesPdf, bulkDownloadIssuesXls } from '../../lib/api/issues.api';
import { apiErrorMessage } from '../../lib/api/client';
import { invalidateProjectIssues } from '../../lib/issue-queries';

// What the bulk-actions bar does with the selected issues: close, delete and
// download them as PDFs or Excel files. bulkDownloadError also carries a
// failed "Export to Excel" from the page header.
export function useIssueBulkActions(projectId: string | undefined, selectedIds: Set<string>, setSelectedIds: Dispatch<SetStateAction<Set<string>>>) {
  const queryClient = useQueryClient();

  const bulkCloseMutation = useMutation({
    mutationFn: () => bulkCloseIssues(projectId!, [...selectedIds]),
    onSuccess: () => {
      setSelectedIds(new Set());
      invalidateProjectIssues(queryClient, projectId);
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteIssues(projectId!, [...selectedIds]),
    onSuccess: () => {
      setSelectedIds(new Set());
      invalidateProjectIssues(queryClient, projectId);
    },
  });

  const [bulkDownloading, setBulkDownloading] = useState<'pdf' | 'xls' | null>(null);
  const [bulkDownloadError, setBulkDownloadError] = useState('');

  async function handleBulkDownloadPdf() {
    if (!projectId) return;
    setBulkDownloadError('');
    setBulkDownloading('pdf');
    try {
      await bulkDownloadIssuesPdf(projectId, [...selectedIds], `issues-export-${new Date().toISOString().slice(0, 10)}.zip`);
    } catch (err) {
      setBulkDownloadError(apiErrorMessage(err));
    } finally {
      setBulkDownloading(null);
    }
  }

  async function handleBulkDownloadXls() {
    if (!projectId) return;
    setBulkDownloadError('');
    setBulkDownloading('xls');
    try {
      await bulkDownloadIssuesXls(projectId, [...selectedIds], `issues-export-${new Date().toISOString().slice(0, 10)}.zip`);
    } catch (err) {
      setBulkDownloadError(apiErrorMessage(err));
    } finally {
      setBulkDownloading(null);
    }
  }

  return {
    bulkCloseMutation, bulkDeleteMutation,
    bulkDownloading, bulkDownloadError, setBulkDownloadError, handleBulkDownloadPdf, handleBulkDownloadXls,
  };
}

export type IssueBulkActions = ReturnType<typeof useIssueBulkActions>;
