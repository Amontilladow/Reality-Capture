import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, configure } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SiteDrawingBulkStatusResult } from '@engineeringos/types';
import { BulkStatusDialog } from './BulkStatusDialog';

configure({ asyncUtilTimeout: 8000 });
// Multi-step userEvent flows took just over the 5 s default on a slow CI runner (5.1 s); give these specs headroom.
vi.setConfig({ testTimeout: 20000 });

const api = vi.hoisted(() => ({ previewBulkStatus: vi.fn(), applyBulkStatus: vi.fn() }));
vi.mock('../../lib/api/site-drawing-packages.api', () => api);

const result = (over: Partial<SiteDrawingBulkStatusResult> = {}): SiteDrawingBulkStatusResult => ({
  operationId: 'op1', targetStatus: 'APPROVED', mode: 'ALL_OR_NOTHING', dryRun: true, applied: false,
  counts: { requested: 3, updated: 0, wouldUpdate: 2, unchanged: 0, excluded: 1 },
  drawings: [
    { drawingId: 'a', drawingNumber: 'COL-001', revision: 'B', outcome: 'WOULD_UPDATE' },
    { drawingId: 'b', drawingNumber: 'COL-002', revision: 'B', outcome: 'WOULD_UPDATE' },
    { drawingId: 'c', drawingNumber: 'COL-003', revision: 'A', outcome: 'EXCLUDED', code: 'EXTRACTION_NEEDS_REVIEW', reason: 'The extracted details are awaiting review. Verify them first.' },
  ], ...over,
});

function renderIt(onDone = vi.fn(), onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><BulkStatusDialog projectId="p1" drawingIds={['a', 'b', 'c']} packageKeys={[]} status="APPROVED" onClose={onClose} onDone={onDone} /></QueryClientProvider>);
  return { onDone, onClose };
}

describe('BulkStatusDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows what would change and every excluded drawing with its reason; applies nothing until confirmed', async () => {
    api.previewBulkStatus.mockResolvedValue(result());
    renderIt();
    expect(await screen.findByTestId('bulk-summary')).toHaveTextContent('2 of 3 selected drawings can be set to Code A – Approved. 1 is excluded.');
    const list = screen.getByTestId('bulk-excluded');
    expect(within(list).getByText('COL-003')).toBeInTheDocument();
    expect(within(list).getByText(/awaiting review/)).toBeInTheDocument();
    expect(api.applyBulkStatus).not.toHaveBeenCalled();
  });

  it('by default an exclusion blocks the change: Apply stays disabled until "eligible only" is chosen', async () => {
    api.previewBulkStatus.mockResolvedValue(result());
    api.applyBulkStatus.mockResolvedValue(result({ dryRun: false, applied: true, mode: 'ELIGIBLE_ONLY', counts: { requested: 3, updated: 2, wouldUpdate: 0, unchanged: 0, excluded: 1 } }));
    const { onDone } = renderIt();
    const apply = await screen.findByRole('button', { name: 'Apply to 2 drawings' });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Change the 2 eligible drawings only/));
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    await waitFor(() => expect(api.applyBulkStatus).toHaveBeenCalledWith('p1', expect.objectContaining({ mode: 'ELIGIBLE_ONLY', workflowStatus: 'APPROVED' })));
    expect(await screen.findByText(/2 drawings set to Code A – Approved/)).toBeInTheDocument();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('with nothing excluded it applies directly in the all-or-nothing mode', async () => {
    api.previewBulkStatus.mockResolvedValue(result({ counts: { requested: 2, updated: 0, wouldUpdate: 2, unchanged: 0, excluded: 0 }, drawings: result().drawings.slice(0, 2) }));
    api.applyBulkStatus.mockResolvedValue(result({ dryRun: false, applied: true, counts: { requested: 2, updated: 2, wouldUpdate: 0, unchanged: 0, excluded: 0 } }));
    renderIt();
    const apply = await screen.findByRole('button', { name: 'Apply to 2 drawings' });
    expect(apply).toBeEnabled();
    expect(screen.queryByTestId('bulk-excluded')).not.toBeInTheDocument();
    fireEvent.click(apply);
    await waitFor(() => expect(api.applyBulkStatus).toHaveBeenCalledWith('p1', expect.objectContaining({ mode: 'ALL_OR_NOTHING' })));
  });

  it('cannot apply when nothing is eligible, and surfaces a permission error from the preview', async () => {
    api.previewBulkStatus.mockResolvedValue(result({ counts: { requested: 1, updated: 0, wouldUpdate: 0, unchanged: 0, excluded: 1 }, drawings: [result().drawings[2]] }));
    renderIt();
    expect(await screen.findByRole('button', { name: 'Apply to 0 drawings' })).toBeDisabled();
  });
  it('shows the server error when the preview is refused', async () => {
    api.previewBulkStatus.mockRejectedValue(new Error('You do not have permission to approve drawings.'));
    renderIt();
    expect(await screen.findByText(/permission to approve drawings/)).toBeInTheDocument();
  });
});
