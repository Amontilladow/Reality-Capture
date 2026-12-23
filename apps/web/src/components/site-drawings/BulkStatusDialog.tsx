import { useEffect, useState } from 'react';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SiteDrawingBulkStatusMode, SiteDrawingBulkStatusResult, SiteDrawingWorkflowStatus } from '@engineeringos/types';
import { previewBulkStatus, applyBulkStatus } from '../../lib/api/site-drawing-packages.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Modal } from '../ui/Modal';
import { WORKFLOW_STATUS_LABELS } from './siteDrawingDisplay';

// Bulk status change from the package view. Always shows a dry run first: what would change, what stays as it is,
// and every excluded drawing WITH its reason. Nothing is written until the person confirms, and by default a
// single exclusion stops the whole change (they must explicitly choose "eligible drawings only").
export function BulkStatusDialog({
  projectId, drawingIds, packageKeys, status, onClose, onDone,
}: {
  projectId: string; drawingIds: string[]; packageKeys: string[]; status: SiteDrawingWorkflowStatus;
  onClose: () => void; onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<SiteDrawingBulkStatusMode>('ALL_OR_NOTHING');
  const [result, setResult] = useState<SiteDrawingBulkStatusResult | null>(null);
  const body = { drawingIds, packageKeys, workflowStatus: status };

  const preview = useQuery({
    queryKey: siteDrawingKeys.bulkPreview(projectId, drawingIds, packageKeys, status),
    queryFn: () => previewBulkStatus(projectId, body),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const apply = useMutation({
    mutationFn: () => applyBulkStatus(projectId, { ...body, mode }),
    onSuccess: (r) => {
      setResult(r);
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.packages(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.packageDrawings(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
    },
  });
  useEffect(() => { if (result) onDone(); }, [result, onDone]);

  const p = preview.data;
  const shown = result ?? p;
  const excluded = shown?.drawings.filter((d) => d.outcome === 'EXCLUDED') ?? [];
  const canConfirm = Boolean(p) && !result && p!.counts.wouldUpdate > 0 && (excluded.length === 0 || mode === 'ELIGIBLE_ONLY');
  const label = WORKFLOW_STATUS_LABELS[status];

  return (
    <Modal open onClose={onClose} eyebrow="Site Drawing Hub" title={`Set status to ${label}`}>
      <div className="space-y-4">
        {preview.isLoading && <p className="text-sm text-ink-500">Checking each selected drawing…</p>}
        {preview.isError && <p className="field-error">{apiErrorMessage(preview.error)}</p>}

        {shown && (
          <>
            <p className="text-sm text-ink-100" data-testid="bulk-summary">
              {result
                ? result.applied
                  ? `${result.counts.updated} drawing${result.counts.updated === 1 ? '' : 's'} set to ${label}.`
                  : 'No drawing was changed.'
                : `${shown.counts.wouldUpdate} of ${shown.counts.requested} selected drawing${shown.counts.requested === 1 ? '' : 's'} can be set to ${label}.`}
              {shown.counts.unchanged > 0 && ` ${shown.counts.unchanged} already ${shown.counts.unchanged === 1 ? 'has' : 'have'} this status.`}
              {excluded.length > 0 && ` ${excluded.length} ${excluded.length === 1 ? 'is' : 'are'} excluded.`}
            </p>

            {excluded.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-warning">Excluded, and why. These are never changed here:</p>
                <ul className="max-h-60 overflow-y-auto divide-y divide-base-700/60 border border-base-600 rounded" data-testid="bulk-excluded">
                  {excluded.map((d) => (
                    <li key={d.drawingId} className="px-4 py-2 text-xs">
                      <span className="font-mono text-ink-100">{d.drawingNumber ?? d.drawingId}</span>
                      {d.revision && <span className="text-ink-500"> · Rev {d.revision}</span>}
                      <div className="text-ink-300">{d.reason}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!result && excluded.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-xs text-ink-500">How should this be applied?</legend>
                <label className="flex items-start gap-2 text-sm">
                  <input type="radio" name="bulk-mode" checked={mode === 'ALL_OR_NOTHING'} onChange={() => setMode('ALL_OR_NOTHING')} />
                  <span>Change nothing. Go back, fix or deselect the excluded drawings first.</span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="radio" name="bulk-mode" checked={mode === 'ELIGIBLE_ONLY'} onChange={() => setMode('ELIGIBLE_ONLY')} />
                  <span>Change the {shown.counts.wouldUpdate} eligible drawing{shown.counts.wouldUpdate === 1 ? '' : 's'} only. Excluded drawings stay as they are.</span>
                </label>
              </fieldset>
            )}

            {apply.isError && <p className="field-error">{apiErrorMessage(apply.error)}</p>}
            <p className="text-xs text-ink-500">
              Only the current revision of each drawing changes; earlier revisions are untouched. Every change is recorded per drawing,
              and the whole change is applied together or not at all.
            </p>
          </>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">{result ? 'Close' : 'Cancel'}</button>
          {!result && (
            <button onClick={() => apply.mutate()} disabled={!canConfirm || apply.isPending} className="btn-primary">
              {apply.isPending ? 'Applying…' : `Apply to ${p?.counts.wouldUpdate ?? 0} drawing${p?.counts.wouldUpdate === 1 ? '' : 's'}`}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
