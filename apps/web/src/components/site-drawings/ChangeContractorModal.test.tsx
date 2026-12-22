import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChangeContractorModal } from './ChangeContractorModal';
import type { SiteDrawingWithCurrentRevision } from '../../lib/api/site-drawings.api';

const api = vi.hoisted(() => ({ changeDocumentContractor: vi.fn() }));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));
const contractors = vi.hoisted(() => ({ listProjectContractors: vi.fn(), createProjectContractor: vi.fn() }));
vi.mock('../../lib/api/project-contractors.api', () => contractors);

const OLD = '11111111-1111-4111-8111-111111111111';
const NEW = '33333333-3333-4333-8333-333333333333';
const doc = {
  id: 'doc-1', drawingNumber: 'MAT-001', drawingTitle: 'Pipe insulation', documentCategory: 'MAIN_CONTRACTOR_MATERIAL',
  contractorId: OLD, contractorName: 'Al Shams Contracting', submissionType: 'main_contractor', discipline: 'MEP',
} as unknown as SiteDrawingWithCurrentRevision;

function renderIt(onClose = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ChangeContractorModal open onClose={onClose} projectId="project-1" drawing={doc} /></QueryClientProvider>);
}

describe('ChangeContractorModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contractors.listProjectContractors.mockResolvedValue([
      { id: OLD, name: 'Al Shams Contracting', partyType: 'main_contractor', isActive: true },
      { id: NEW, name: 'Bin Omran Contracting', partyType: 'main_contractor', isActive: true },
    ]);
  });

  it('moves the document to the chosen main contractor and says what is kept', async () => {
    api.changeDocumentContractor.mockResolvedValue({ ...doc, contractorId: NEW });
    const onClose = vi.fn();
    renderIt(onClose);
    expect(screen.getByText(/keeps its number, revisions, history, share links and QR codes/)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Subcontractor' })).not.toBeInTheDocument();
    const move = screen.getByRole('button', { name: 'Move document' });
    expect(move).toBeDisabled();

    await waitFor(() => expect(contractors.listProjectContractors).toHaveBeenCalledWith('project-1', 'main_contractor'));
    await userEvent.click(screen.getByRole('combobox', { name: 'Main contractor' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bin Omran Contracting' }));
    await userEvent.click(move);

    await waitFor(() => expect(api.changeDocumentContractor).toHaveBeenCalledWith('project-1', 'doc-1', { contractorId: NEW }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('keeps the move disabled for the contractor it already has, and shows a refusal from the server', async () => {
    api.changeDocumentContractor.mockRejectedValue(new Error('Document number "MAT-001" already exists for that contractor.'));
    renderIt();
    await waitFor(() => expect(contractors.listProjectContractors).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('combobox', { name: 'Main contractor' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Al Shams Contracting' }));
    expect(screen.getByRole('button', { name: 'Move document' })).toBeDisabled();

    await userEvent.click(screen.getByRole('combobox', { name: 'Main contractor' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bin Omran Contracting' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move document' }));
    expect(await screen.findByText(/already exists for that contractor/)).toBeInTheDocument();
  });
});
