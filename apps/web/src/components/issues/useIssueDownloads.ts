import { useState } from 'react';
import { downloadIssuePdf, downloadIssueXls, type IssueDetailItem } from '../../lib/api/issues.api';
import { apiErrorMessage } from '../../lib/api/client';

/** The issue's PDF and Excel downloads: which one is being prepared, and the last download error. */
export function useIssueDownloads(projectId: string, issueId: string, issue: IssueDetailItem | undefined) {
  const [downloading, setDownloading] = useState<'pdf' | 'xls' | null>(null);
  const [downloadError, setDownloadError] = useState('');

  async function handleDownloadPdf() {
    if (!issue) return;
    setDownloadError('');
    setDownloading('pdf');
    try {
      await downloadIssuePdf(projectId, issueId, `${issue.issueNumber ?? issue.id}.pdf`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(null);
    }
  }

  async function handleDownloadXls() {
    if (!issue) return;
    setDownloadError('');
    setDownloading('xls');
    try {
      await downloadIssueXls(projectId, issueId, `${issue.issueNumber ?? issue.id}.xlsx`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(null);
    }
  }

  return { downloading, downloadError, handleDownloadPdf, handleDownloadXls };
}
