import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SiteDrawingDetailDrawer } from './SiteDrawingDetailDrawer';
import { useAuthStore } from '../../store/auth.store';

// Revision lifecycle (Current / Superseded), consultant workflow status and construction classification are three
// separate things on screen; a superseded revision is view-only and unmistakably marked.
const api = vi.hoisted(() => ({
  getSiteDrawing: vi.fn(), listSiteDrawingRevisions: vi.fn(), getSiteDrawingDownloadUrl: vi.fn(), listOfflinePackages: vi.fn(),
  getSiteDrawingNotifyMe: vi.fn(), setSiteDrawingNotifyMe: vi.fn(), startOfflinePackage: vi.fn(), getDocumentPermissions: vi.fn(),
}));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));
vi.mock('./SiteDrawingPdfViewer', () => ({ SiteDrawingPdfViewer: ({ fileUrl }: { fileUrl: string }) => <div data-testid="pdf-viewer">{fileUrl}</div> }));

const rev = (o: Record<string, unknown>) => ({
  id: 'r', companyId: 'c', projectId: 'p', drawingId: 'd1', revisionNumber: '00', workflowStatus: 'APPROVED', isSuperseded: false, offlineEligibility: true,
  synchronizationStatus: 'NOT_APPLICABLE', documentClassification: 'CONSTRUCTION', extractionStatus: 'CONFIRMED', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...o,
});
const rev00 = rev({ id: 'r0', revisionNumber: '00', isSuperseded: true, workflowStatus: 'APPROVED', sourceProvider: 'aconex', fileSizeBytes: 2048 });
const rev01 = rev({ id: 'r1', revisionNumber: '01', workflowStatus: 'UNDER_REVIEW', sourceProvider: 'bim360', reviewNotes: 'Title differs from Rev 00; verify.' });

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><SiteDrawingDetailDrawer projectId="p" drawingId="d1" onClose={() => {}} /></QueryClientProvider>);
}

describe('SiteDrawingDetailDrawer: revisions and superseded protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getSiteDrawing.mockResolvedValue({
      id: 'd1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', sourceProvider: 'aconex', currentRevisionId: 'r1', currentRevision: rev01,
    });
    api.listSiteDrawingRevisions.mockResolvedValue([rev01, rev00]);
    api.listOfflinePackages.mockResolvedValue([]);
    api.getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
    api.getSiteDrawingNotifyMe.mockResolvedValue({ notifying: true });
    api.getSiteDrawingDownloadUrl.mockResolvedValue({ url: 'https://signed.test/derived/copy.pdf', expiresInSeconds: 300, workflowStatus: 'SUPERSEDED', isSuperseded: true, watermarked: true });
  });

  async function openHistory() {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Revision history' }));
  }

  it.each([
    ['add', ['Add revision', 'Re-extract', 'Add consultant comments']],
    ['editDetails', ['Edit']],
    ['approve', ['Code A – Approved']],
    ['delete', ['Delete drawing']],
    ['changeContractor', ['Change']],
  ])('someone who may only "%s" is offered only that', async (action, own) => {
    const every = ['Add revision', 'Re-extract', 'Add consultant comments', 'Edit', 'Code A – Approved', 'Delete drawing', 'Change'];
    const isDocument = action === 'changeContractor';
    if (isDocument) api.getSiteDrawing.mockResolvedValue({ id: 'd1', drawingNumber: 'MS-1', drawingTitle: 'Method', documentCategory: 'METHOD_STATEMENT', contractorName: 'Synthetic Co', currentRevisionId: 'r1', currentRevision: rev01 });
    api.getDocumentPermissions.mockResolvedValue({ ...{ add: false, edit: false, editDetails: false, changeContractor: false, approve: false, delete: false }, [action]: true });
    renderIt();
    expect(await screen.findByRole('button', { name: own[0] })).toBeInTheDocument();
    expect(every.filter((name) => screen.queryByRole('button', { name }))).toEqual(own);
    expect(screen.getByRole('button', { name: 'Revision history' })).toBeInTheDocument();
  });

  it('history keeps lifecycle, workflow status and provenance as separate, visible facts', async () => {
    await openHistory();
    const r1 = within(await screen.findByTestId('revision-row-01'));
    expect(r1.getByText('Current revision')).toBeInTheDocument();
    expect(r1.getByText(/via BIM 360/i)).toBeInTheDocument();
    expect(r1.getByText(/Title differs from Rev 00/)).toBeInTheDocument(); // review comment
    const r0 = within(screen.getByTestId('revision-row-00'));
    expect(r0.getByText('Superseded')).toBeInTheDocument();
    expect(r0.getByText(/via Aconex/i)).toBeInTheDocument();
    expect(r0.queryByText('Current revision')).not.toBeInTheDocument();
    // the superseded revision keeps ITS own consultant status; it is not rewritten to "Superseded"
    expect(r0.getByText(/Approved/)).toBeInTheDocument();
    // an Under Review revision is current but NOT valid for site use
    expect(r1.queryByText('Valid for site use')).not.toBeInTheDocument();
  });

  it('shows "Valid for site use" on a site drawing only once M4 Engineering has released it', async () => {
    const row = async (o: Record<string, unknown>, documentCategory = 'SITE_DRAWING') => {
      cleanup();
      const current = rev({ id: 'r1', revisionNumber: '01', ...o });
      api.getSiteDrawing.mockResolvedValue({ id: 'd1', drawingNumber: 'A-101', drawingTitle: 'Plan', documentCategory, currentRevisionId: 'r1', currentRevision: current });
      api.listSiteDrawingRevisions.mockResolvedValue([current]);
      await openHistory();
      return within(await screen.findByTestId('revision-row-01')).queryByText('Valid for site use');
    };
    for (const workflowStatus of ['APPROVED', 'APPROVED_WITH_COMMENTS']) {
      expect(await row({ workflowStatus, m4ReleaseStatus: 'PENDING_REVIEW' })).toBeNull();
      expect(await row({ workflowStatus })).toBeNull();
      expect(await row({ workflowStatus, m4ReleaseStatus: 'RELEASED' })).toBeInTheDocument();
    }
    // Materials, calculations and method statements have no M4 release step and keep their rule.
    expect(await row({ workflowStatus: 'APPROVED' }, 'METHOD_STATEMENT')).toBeInTheDocument();
  });

  it('opening a superseded revision shows the SUPERSEDED / NOT FOR CONSTRUCTION warning and the server-watermarked copy', async () => {
    await openHistory();
    await userEvent.click(within(await screen.findByTestId('revision-row-00')).getByRole('button', { name: /view \(watermarked\)/i }));
    expect(await screen.findByTestId('superseded-view-banner')).toHaveTextContent(/SUPERSEDED — NOT FOR CONSTRUCTION/);
    expect(await screen.findByTestId('pdf-viewer')).toHaveTextContent('/derived/copy.pdf');
    expect(api.getSiteDrawingDownloadUrl).toHaveBeenCalledWith('p', 'r0'); // 'view' purpose only
  });

  it('never offers a download for a superseded revision', async () => {
    await openHistory();
    await userEvent.click(within(await screen.findByTestId('revision-row-00')).getByRole('button', { name: /view/i }));
    await screen.findByTestId('pdf-viewer');
    expect(screen.queryByRole('button', { name: /download/i })).not.toBeInTheDocument();
    expect(api.getSiteDrawingDownloadUrl).not.toHaveBeenCalledWith('p', 'r0', 'download');
  });

  it('the current revision has no superseded banner', async () => {
    await openHistory();
    await userEvent.click(within(await screen.findByTestId('revision-row-01')).getByRole('button', { name: 'View' }));
    await screen.findByTestId('pdf-viewer');
    expect(screen.queryByTestId('superseded-view-banner')).not.toBeInTheDocument();
  });

  describe('Download PDF button (current revision only)', () => {
    const asRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'u1', companyId: 'c', companyRole } as never });
    it.each(['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager'])('is offered to %s, whatever the status', async (role) => {
      asRole(role);
      renderIt();
      expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    });
    // EDAR (Moe, 24 Dec 2026): the Construction Team downloads only drawings M4 Engineering has released. A consultant
    // Code A alone is not enough.
    it.each(['construction_manager', 'project_engineer'])('is offered to %s only once M4 Engineering released it', async (role) => {
      asRole(role);
      renderIt(); // current revision is Under review
      await screen.findByRole('button', { name: 'Revision history' });
      expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
      expect(screen.getByText(/has not been released for construction by M4 Engineering/)).toBeInTheDocument();
      cleanup();
      const codeAOnly = { ...rev01, workflowStatus: 'APPROVED', m4ReleaseStatus: 'PENDING_REVIEW' };
      api.getSiteDrawing.mockResolvedValue({ id: 'd1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', sourceProvider: 'aconex', currentRevisionId: 'r1', currentRevision: codeAOnly });
      api.listSiteDrawingRevisions.mockResolvedValue([codeAOnly, rev00]);
      renderIt();
      await screen.findByRole('button', { name: 'Revision history' });
      expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
      cleanup();
      const approved = { ...rev01, workflowStatus: 'APPROVED', m4ReleaseStatus: 'RELEASED' };
      api.getSiteDrawing.mockResolvedValue({ id: 'd1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', sourceProvider: 'aconex', currentRevisionId: 'r1', currentRevision: approved });
      api.listSiteDrawingRevisions.mockResolvedValue([approved, rev00]);
      renderIt();
      expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    });
    it.each(['bim_coordinator', 'qa_qc_manager', 'client_representative'])('is not offered to %s', async (role) => {
      asRole(role);
      renderIt();
      await screen.findByRole('button', { name: 'Revision history' });
      expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
    });
  });

  // EDAR: a Site Drawing shows its M4 Engineering status apart from the consultant status, offers the Engineering review
  // tab, and does not draw a second stamp over a copy the server already stamped.
  it('shows the M4 Engineering banner and review tab, and skips the on-screen stamp on a server-stamped copy', async () => {
    useAuthStore.setState({ user: { id: 'u1', companyId: 'c', companyRole: 'construction_manager' } as never });
    const pending = { ...rev01, workflowStatus: 'APPROVED', m4ReleaseStatus: 'PENDING_REVIEW' };
    api.getSiteDrawing.mockResolvedValue({ id: 'd1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', sourceProvider: 'aconex', currentRevisionId: 'r1', currentRevision: pending, documentCategory: 'SITE_DRAWING' });
    api.listSiteDrawingRevisions.mockResolvedValue([pending, rev00]);
    api.getSiteDrawingDownloadUrl.mockResolvedValue({ url: 'https://signed.test/derived/edar-pending.pdf', expiresInSeconds: 300, workflowStatus: 'APPROVED', isSuperseded: false, watermarked: true, edarStamp: 'pending' });
    renderIt();
    const banner = await screen.findByTestId('edar-banner');
    expect(banner).toHaveTextContent(/Not released for construction/);
    expect(screen.getByText('Consultant status')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Engineering review' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open PDF' }));
    expect(await screen.findByTestId('pdf-viewer')).toHaveTextContent('edar-pending.pdf');
  });

  // Projects Documents Hub, Phase 3: a document shows its category and contractor, and is never "for construction".
  it('a method statement shows its category, contractor and submission type, and is watermarked NOT FOR USE when superseded', async () => {
    api.getSiteDrawing.mockResolvedValue({
      id: 'd1', drawingNumber: 'MS-01', drawingTitle: 'Excavation method', sourceProvider: 'internal', currentRevisionId: 'r1', currentRevision: rev01,
      documentCategory: 'METHOD_STATEMENT', discipline: 'Civil', contractorName: 'M4 MEP', submissionType: 'subcontractor',
    });
    renderIt();
    expect(await screen.findByText('Document No.')).toBeInTheDocument();
    expect(screen.queryByText('Drawing No.')).not.toBeInTheDocument();
    expect(screen.getAllByText('Method Statements').length).toBeGreaterThan(0);
    expect(screen.getByText('M4 MEP')).toBeInTheDocument();
    expect(screen.getByText('Subcontractor')).toBeInTheDocument();
    expect(screen.getByText(/Do not treat it as approved yet/)).toBeInTheDocument();
    expect(screen.queryByText(/for construction/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Revision history' }));
    await userEvent.click(within(await screen.findByTestId('revision-row-00')).getByRole('button', { name: /view \(watermarked\)/i }));
    expect(await screen.findByTestId('superseded-view-banner')).toHaveTextContent(/SUPERSEDED — NOT FOR USE/);
  });

  describe('Word, Excel and PowerPoint revisions', () => {
    const asRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'u1', companyId: 'c', companyRole } as never });
    const docx = (o: Record<string, unknown>) => rev({ storageKey: 'c/documents/p/abc.docx', ...o });
    function setUp(current: Record<string, unknown>) {
      api.getSiteDrawing.mockResolvedValue({ id: 'd1', drawingNumber: 'MS-001', drawingTitle: 'Excavation', documentCategory: 'METHOD_STATEMENT', currentRevisionId: current.id, currentRevision: current });
      api.listSiteDrawingRevisions.mockResolvedValue([current]);
      api.getSiteDrawingDownloadUrl.mockResolvedValue({ url: 'https://signed.test/original.docx', expiresInSeconds: 300, workflowStatus: 'APPROVED', isSuperseded: false, watermarked: false });
    }

    it('offers "Open document" in the file viewer, not the PDF viewer, and hides QR sharing', async () => {
      asRole('site_engineer');
      setUp(docx({ id: 'r1', revisionNumber: '01' }));
      renderIt();
      await userEvent.click(await screen.findByRole('button', { name: 'Open document' }));
      expect(await screen.findByRole('dialog', { name: 'MS-001_Rev-01.docx' })).toBeInTheDocument();
      expect(screen.queryByTestId('pdf-viewer')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /open pdf/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /share with qr/i })).not.toBeInTheDocument();
    });

    it('a superseded Word revision opens with a SUPERSEDED banner', async () => {
      asRole('site_engineer');
      setUp(docx({ id: 'r0', revisionNumber: '00', isSuperseded: true }));
      renderIt();
      await userEvent.click(await screen.findByRole('button', { name: 'Open document' }));
      const dialog = await screen.findByRole('dialog', { name: 'MS-001_Rev-00.docx' });
      expect(within(dialog).getByRole('status')).toHaveTextContent(/SUPERSEDED/);
    });
  });
});

