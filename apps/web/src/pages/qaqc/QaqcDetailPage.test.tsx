import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import QaqcDetailPage from './QaqcDetailPage';
import * as qaqcApi from '../../lib/api/qaqc-records.api';
import * as capturesApi from '../../lib/api/captures.api';
import * as client from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { confirmDialog } from '../../store/confirm.store';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => ({
  stubAll: (real: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn() : v])),
}));
vi.mock('../../lib/api/qaqc-records.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/captures.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn().mockResolvedValue({ id: 'p1', name: 'Yamm Beach Villas' }) }));
vi.mock('../../lib/api/client', async (orig) => ({ ...(await orig<typeof import('../../lib/api/client')>()), apiDownload: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/workspace/SaveButton', () => ({ SaveButton: () => null }));
vi.mock('../../components/risk/RiskIntelligenceSection', () => ({ InlineRiskAssessment: () => <div>risk assessment widget</div> }));

const record = {
  id: 'q1', recordType: 'ncr', recordNumber: 'YBV-NCR-004', subject: 'Honeycombing at column C4', description: 'Visible voids.',
  status: 'open', priority: 'high', discipline: 'structural', issuedByName: 'Ali', assignedToName: null, dueDate: null,
  locationName: 'Villa 3', createdAt: '2026-12-01T08:00:00Z', response: null,
};

function renderPage(type = 'ncr') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/projects/p1/qaqc/${type}/q1`]}>
        <Routes>
          <Route path="/projects/:projectId/qaqc/:recordType/:id" element={<QaqcDetailPage />} />
          <Route path="/projects/:projectId/qaqc/:recordType" element={<div>qaqc list page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const asRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'me', companyRole } as never, accessToken: 't', isHydrated: true });

describe('QaqcDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asRole('civil_engineer');
    vi.mocked(qaqcApi.getQaqcRecord).mockResolvedValue(record as never);
    vi.mocked(qaqcApi.getQaqcAttachments).mockResolvedValue([]);
    vi.mocked(qaqcApi.getQaqcCaptures).mockResolvedValue([]);
  });

  it('says the record was not found', async () => {
    vi.mocked(qaqcApi.getQaqcRecord).mockResolvedValue(undefined as never);
    renderPage();
    expect(await screen.findByText('NCR not found.')).toBeInTheDocument();
  });

  it('shows the record read-only to a role outside the workflow', async () => {
    renderPage();
    expect(await screen.findByText('Honeycombing at column C4')).toBeInTheDocument();
    expect(screen.getByText('YBV-NCR-004', { selector: 'div' })).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
    expect(screen.getByText('No response yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit response/ })).toBeNull();
    expect(screen.queryByText('Add document')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    // NCRs feed the risk engine.
    expect(screen.getByText('risk assessment widget')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to NCRs' })).toHaveAttribute('href', '/projects/p1/qaqc/ncr');
  });

  it('lets construction respond to an open NCR, trimming the text', async () => {
    asRole('construction_manager');
    vi.mocked(qaqcApi.respondToQaqcRecord).mockResolvedValue({} as never);
    renderPage();
    const submit = await screen.findByRole('button', { name: /Submit response/ });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Write the response…'), { target: { value: '  Repaired with grout.  ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(qaqcApi.respondToQaqcRecord).toHaveBeenCalledWith('p1', 'q1', 'Repaired with grout.'));
    // Construction issues WIR/MIR but not NCR, so no issue-evidence upload; response evidence is open.
    expect(screen.getAllByText('Add document')).toHaveLength(1);
  });

  it('swaps responders for a WIR: QA/QC responds, construction does not', async () => {
    vi.mocked(qaqcApi.getQaqcRecord).mockResolvedValue({ ...record, recordType: 'wir' } as never);
    asRole('construction_manager');
    const { unmount } = renderPage('wir');
    await screen.findByText('Honeycombing at column C4');
    expect(screen.queryByRole('button', { name: /Submit response/ })).toBeNull();
    expect(screen.queryByText('risk assessment widget')).toBeNull();
    unmount();
    asRole('qaqc_engineer');
    renderPage('wir');
    expect(await screen.findByRole('button', { name: /Submit response/ })).toBeInTheDocument();
  });

  it('lets QA/QC confirm a pending record, and requires a reason to reject', async () => {
    vi.mocked(qaqcApi.getQaqcRecord).mockResolvedValue({
      ...record, status: 'pending_confirmation', response: 'Fixed.', respondedByName: 'Omar', respondedAt: '2026-12-02T09:00:00Z',
    } as never);
    vi.mocked(qaqcApi.confirmQaqcRecord).mockResolvedValue({} as never);
    asRole('qa_qc_manager');
    renderPage();
    expect(await screen.findByText(/Responded by Omar on .*awaiting QAQC confirmation/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }));
    const sendBack = screen.getByRole('button', { name: /Send back \(reopen\)/ });
    expect(sendBack).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Reason for rejecting (required)…'), { target: { value: ' Not grouted ' } });
    fireEvent.click(sendBack);
    await waitFor(() => expect(qaqcApi.confirmQaqcRecord).toHaveBeenCalledWith('p1', 'q1', 'rejected', 'Not grouted'));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm & close NCR/ }));
    await waitFor(() => expect(qaqcApi.confirmQaqcRecord).toHaveBeenLastCalledWith('p1', 'q1', 'confirmed', undefined));
  });

  it('shows "awaiting confirmation" to someone who cannot confirm', async () => {
    vi.mocked(qaqcApi.getQaqcRecord).mockResolvedValue({ ...record, status: 'pending_confirmation' } as never);
    renderPage();
    expect(await screen.findByText('Awaiting confirmation from QAQC.')).toBeInTheDocument();
  });

  it('notes who closed it and the reopen reason', async () => {
    vi.mocked(qaqcApi.getQaqcRecord).mockResolvedValue({ ...record, status: 'reopened', confirmationComment: 'Still voids' } as never);
    renderPage();
    expect(await screen.findByText('Reopened by QAQC: Still voids')).toBeInTheDocument();
  });

  it('splits attachments and photos into issue and response evidence', async () => {
    vi.mocked(qaqcApi.getQaqcAttachments).mockResolvedValue([
      { id: 'a1', filename: 'method.pdf', sizeBytes: 2048, documentType: 'other', uploadedAt: '2026-12-01T08:00:00Z' },
      { id: 'a2', filename: 'repair.pdf', sizeBytes: 1024, kind: 'response', uploadedAt: '2026-12-01T08:00:00Z' },
    ] as never);
    vi.mocked(qaqcApi.getQaqcCaptures).mockResolvedValue([{ id: 'c1', title: 'Before', kind: 'issue' }] as never);
    renderPage();
    expect(await screen.findByText('method.pdf')).toBeInTheDocument();
    expect(screen.getByText('repair.pdf')).toBeInTheDocument();
    expect(screen.getByText('Before')).toBeInTheDocument();
    expect(screen.getByText('No photos attached yet.')).toBeInTheDocument(); // response photos
  });

  it('uploads a photo as a capture and links it as issue evidence', async () => {
    asRole('qaqc_engineer');
    vi.mocked(capturesApi.uploadCapture).mockResolvedValue({ id: 'cap9' } as never);
    vi.mocked(qaqcApi.linkQaqcCapture).mockResolvedValue({} as never);
    renderPage();
    await screen.findByText('Honeycombing at column C4');
    const input = screen.getAllByText('Add photo')[0].querySelector('input') as HTMLInputElement;
    const file = new File(['x'], 'p.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(qaqcApi.linkQaqcCapture).toHaveBeenCalledWith('p1', 'q1', 'cap9', 'issue'));
    expect(capturesApi.uploadCapture).toHaveBeenCalledWith('p1', file, { captureType: 'photo_standard', origin: 'qaqc_evidence' });
  });

  it('lets an admin delete the record after confirming, then returns to the list', async () => {
    asRole('company_admin');
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(qaqcApi.deleteQaqcRecord).mockResolvedValue({} as never);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Delete/ }));
    expect(await screen.findByText('qaqc list page')).toBeInTheDocument();
    expect(confirmDialog).toHaveBeenCalledWith('Delete this NCR? This cannot be undone.');
  });

  it('downloads the PDF named after the record number and reports failure', async () => {
    vi.mocked(client.apiDownload).mockRejectedValue(new Error('No PDF'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Download PDF/ }));
    expect(await screen.findByText('No PDF')).toBeInTheDocument();
    expect(client.apiDownload).toHaveBeenCalledWith('/projects/p1/qaqc/q1/pdf', 'YBV-NCR-004.pdf');
  });
});
