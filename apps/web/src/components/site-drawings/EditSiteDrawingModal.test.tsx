import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditSiteDrawingModal } from './EditSiteDrawingModal';

const api = vi.hoisted(() => ({ updateSiteDrawing: vi.fn(), checkSiteDrawingNumberExists: vi.fn() }));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));

const drawing = {
  id: 'd1', drawingNumber: 'P0059-K00555-M4C-XXXX-XX-SD-CW-000004', drawingTitle: 'Wall', discipline: 'CW', originator: 'Sara Ali',
  currentRevision: { revisionNumber: '00' },
} as never;

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><EditSiteDrawingModal open onClose={() => {}} projectId="p" drawing={drawing} /></QueryClientProvider>);
}

describe('EditSiteDrawingModal: register columns', () => {
  beforeEach(() => { vi.clearAllMocks(); api.checkSiteDrawingNumberExists.mockResolvedValue({ exists: false }); api.updateSiteDrawing.mockResolvedValue({}); });

  it('shows discipline and originator, prefilled', () => {
    renderIt();
    expect(screen.getByLabelText('Discipline')).toHaveValue('CW');
    expect(screen.getByLabelText('Originator')).toHaveValue('Sara Ali');
  });

  it('sends only the columns that were changed', async () => {
    renderIt();
    const d = screen.getByLabelText('Discipline');
    await userEvent.clear(d); await userEvent.type(d, 'ST');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const payload = api.updateSiteDrawing.mock.calls[0][2];
    expect(payload).toMatchObject({ discipline: 'ST' });
    expect(payload).not.toHaveProperty('originator');
    expect(payload).not.toHaveProperty('buildingOrZone');
  });
});
