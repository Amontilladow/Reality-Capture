import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SiteDrawingImportBatch, SiteDrawingReviewQueueItem } from '../../lib/api/site-drawings.api';

vi.mock('../../lib/api/site-drawings.api', () => ({
  listImportBatches: vi.fn(), listReviewQueue: vi.fn(), resolveReview: vi.fn(), confirmRevisionAsNew: vi.fn(),
  splitRevisionAsNewDrawing: vi.fn(), deleteSiteDrawing: vi.fn(), deleteImportBatch: vi.fn(), clearImportActivity: vi.fn(), getDocumentPermissions: vi.fn(),
}));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('./RevisionConflictsSection', () => ({ RevisionConflictsSection: () => <div>revision conflicts</div> }));

import * as sdApi from '../../lib/api/site-drawings.api';
import { confirmDialog } from '../../store/confirm.store';
import { ImportActivityModal } from './ImportActivityModal';

const api = vi.mocked(sdApi);

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function batch(over: Partial<SiteDrawingImportBatch> = {}): SiteDrawingImportBatch {
  return {
    id: 'b1', companyId: 'c1', projectId: 'p1', sourceSystem: 'sharepoint', originalFilename: 'IFC package.zip', storageKey: 'k',
    status: 'COMPLETED', fileCount: 1, createdCount: 1, revisionCount: 1, conflictCount: 0, skippedCount: 0, errorCount: 0,
    unsupportedCount: 0, uploadedBy: 'u1', createdAt: '2026-12-01T00:00:00Z',
    ...over,
  } as SiteDrawingImportBatch;
}

function item(over: Partial<SiteDrawingReviewQueueItem> = {}): SiteDrawingReviewQueueItem {
  return {
    id: 'rev-1', drawingId: 'd1', drawingNumber: 'A-101', drawingTitle: 'Ground floor plan', revisionNumber: 'B',
    extractionStatus: 'NEEDS_REVIEW', isPendingPromotion: false,
    extractedFieldsRaw: { drawingNumber: 'A-101', drawingTitle: null, source: 'ocr', confidence: 0.634 },
    ...over,
  } as unknown as SiteDrawingReviewQueueItem;
}

beforeEach(() => {
  vi.clearAllMocks();
  api.listImportBatches.mockResolvedValue([]);
  api.listReviewQueue.mockResolvedValue([]);
  api.getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
});

describe('ImportActivityModal', () => {
  it('does not fetch while closed', () => {
    wrap(<ImportActivityModal open={false} onClose={vi.fn()} projectId="p1" />);
    expect(api.listImportBatches).not.toHaveBeenCalled();
    expect(api.listReviewQueue).not.toHaveBeenCalled();
  });

  it('shows the batches and the review queue, but no actions, to someone who may not use them', async () => {
    api.getDocumentPermissions.mockResolvedValue({ add: false, edit: false, editDetails: false, changeContractor: false, approve: false, delete: false });
    api.listImportBatches.mockResolvedValue([batch()]);
    api.listReviewQueue.mockResolvedValue([item()]);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" />);
    expect(await screen.findByText('IFC package.zip')).toBeInTheDocument();
    for (const name of ['Clear all', 'Delete']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Review Queue/ }));
    expect(await screen.findByText(/Waiting for someone who may edit/)).toBeInTheDocument();
    for (const name of ['Delete drawing', 'Confirm']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('shows "No imports yet." for an empty batch list', async () => {
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" />);
    expect(await screen.findByText('No imports yet.')).toBeInTheDocument();
    expect(api.listImportBatches).toHaveBeenCalledWith('p1');
  });

  it('summarises batch counts with correct plurals and hides counts for pending batches', async () => {
    api.listImportBatches.mockResolvedValue([
      batch({ id: 'b1', fileCount: 3, unsupportedCount: 2, createdCount: 2, revisionCount: 1, skippedCount: 0, conflictCount: 1, errorCount: 1, errorMessage: 'One PDF was corrupt', status: 'PARTIAL' }),
      batch({ id: 'b2', originalFilename: 'pending.zip', status: 'PENDING' }),
    ]);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" />);
    expect(await screen.findByText('IFC package.zip')).toBeInTheDocument();
    const summary = screen.getByText(/3 PDFs \(\+2 unsupported skipped\)/);
    expect(summary.textContent).toContain('2 new · 1 revision ·');
    expect(summary.textContent).toContain('0 skipped (duplicate)');
    expect(summary.textContent).toContain('1 need review');
    expect(summary.textContent).toContain('1 error');
    expect(summary.textContent).not.toContain('1 errors');
    expect(screen.getByText('One PDF was corrupt')).toBeInTheDocument();
    expect(screen.getByText('Completed with errors')).toBeInTheDocument();
    expect(screen.getAllByText(/SharePoint ·/)).toHaveLength(2);
    // pending batch: no counts line
    expect(screen.getAllByText(/skipped \(duplicate\)/)).toHaveLength(1);
  });

  it('deletes one batch after confirming, and clears all batches', async () => {
    const user = userEvent.setup();
    api.listImportBatches.mockResolvedValue([batch({ id: 'b1' }), batch({ id: 'b2', originalFilename: 'second.zip' })]);
    api.deleteImportBatch.mockResolvedValue({} as never);
    vi.mocked(confirmDialog).mockResolvedValue(true);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" />);
    await screen.findByText('second.zip');
    await user.click(screen.getAllByRole('button', { name: /^Delete$/ })[1]);
    await waitFor(() => expect(api.deleteImportBatch).toHaveBeenCalledWith('p1', 'b2'));
    api.deleteImportBatch.mockClear();
    api.clearImportActivity.mockResolvedValue({ message: 'ok', cleared: 2 } as never);
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(confirmDialog).toHaveBeenLastCalledWith(expect.stringContaining('Remove all 2 import batches'));
    await waitFor(() => expect(api.clearImportActivity).toHaveBeenCalledWith('p1'));
  });

  it('shows the review count on the tab and an empty review state', async () => {
    const user = userEvent.setup();
    api.listReviewQueue.mockResolvedValue([item()]);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Review Queue (1)' }));
    expect(screen.getByText('revision conflicts')).toBeInTheDocument();
    expect(screen.getByText(/OCR, 63% confidence/)).toBeInTheDocument();
    expect(screen.getByText(/— \(no title read\)/)).toBeInTheDocument();
  });

  it('resolves a current item sending only the changed fields and a trimmed note', async () => {
    const user = userEvent.setup();
    api.listReviewQueue.mockResolvedValue([item()]);
    api.resolveReview.mockResolvedValue({} as never);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" initialTab="review" />);
    const confirm = await screen.findByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    const rev = screen.getByLabelText('Revision');
    await user.clear(rev);
    await user.type(rev, 'C');
    await user.type(screen.getByLabelText('Review notes (required)'), '  checked title block  ');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(api.resolveReview).toHaveBeenCalledWith('p1', 'rev-1', {
      drawingNumber: undefined, drawingTitle: undefined, revisionNumber: 'C', reviewNotes: 'checked title block',
    }));
  });

  it('confirms a pending item as a new revision with only a note', async () => {
    const user = userEvent.setup();
    api.listReviewQueue.mockResolvedValue([item({ isPendingPromotion: true, extractedFieldsRaw: undefined })]);
    api.confirmRevisionAsNew.mockResolvedValue({} as never);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" initialTab="review" />);
    expect(await screen.findByText('· not yet applied to the register')).toBeInTheDocument();
    expect(screen.getByText('Nothing could be extracted from this file.')).toBeInTheDocument();
    const btn = await screen.findByRole('button', { name: 'Confirm as new revision' });
    expect(btn).toBeDisabled();
    await user.type(screen.getByLabelText('Review notes (required)'), 'same sheet');
    await user.click(btn);
    await waitFor(() => expect(api.confirmRevisionAsNew).toHaveBeenCalledWith('p1', 'rev-1', 'same sheet'));
  });

  it('splits a pending item into a new drawing with the corrected identity', async () => {
    const user = userEvent.setup();
    api.listReviewQueue.mockResolvedValue([item({ isPendingPromotion: true })]);
    api.splitRevisionAsNewDrawing.mockRejectedValue(new Error('Number already used'));
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" initialTab="review" />);
    await user.click(await screen.findByRole('radio', { name: 'A different drawing' }));
    expect(screen.getByRole('radio', { name: 'A different drawing' })).toHaveAttribute('aria-checked', 'true');
    const number = screen.getByLabelText('New drawing number');
    await user.clear(number);
    await user.type(number, 'A-102');
    await user.type(screen.getByLabelText('Review notes (required)'), 'different sheet');
    await user.click(screen.getByRole('button', { name: 'Split into a new drawing' }));
    await waitFor(() => expect(api.splitRevisionAsNewDrawing).toHaveBeenCalledWith('p1', 'rev-1', {
      drawingNumber: 'A-102', drawingTitle: 'Ground floor plan', revisionNumber: 'B', reviewNotes: 'different sheet',
    }));
    expect(await screen.findByText('Number already used')).toBeInTheDocument();
  });

  it('deletes the flagged drawing after confirmation', async () => {
    const user = userEvent.setup();
    api.listReviewQueue.mockResolvedValue([item()]);
    api.deleteSiteDrawing.mockResolvedValue({} as never);
    vi.mocked(confirmDialog).mockResolvedValue(true);
    wrap(<ImportActivityModal open onClose={vi.fn()} projectId="p1" initialTab="review" />);
    await user.click(await screen.findByRole('button', { name: /Delete drawing/ }));
    await waitFor(() => expect(api.deleteSiteDrawing).toHaveBeenCalledWith('p1', 'd1'));
  });
});
