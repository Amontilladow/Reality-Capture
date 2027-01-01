import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EngineeringReviewPanel } from './EngineeringReviewPanel';
import { ConfirmHost } from '../../ui/ConfirmHost';

// EDAR: the reviewer's panel keeps the consultant status and the M4 release status apart, and Release is only possible
// once every engineering action is closed.
const api = vi.hoisted(() => ({ getDrawingReview: vi.fn(), getEdarPeople: vi.fn(), releaseDrawing: vi.fn() }));
vi.mock('../../../lib/api/edar.api', async (orig) => ({ ...(await orig<typeof import('../../../lib/api/edar.api')>()), ...api }));
const getDocumentPermissions = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../../lib/api/site-drawings.api')>()), getDocumentPermissions }));

const settings = {
  codeALabel: 'Code A: Approved', codeADescription: '', codeBLabel: 'Code B: Approved with comments', codeBDescription: '',
  slaHours: 24, reminderHours: 12, escalationHours: 20, workingHoursEnabled: true, workingDays: [1, 2, 3, 4, 5], workingStart: '08:00', workingEnd: '17:00', timeZone: 'Asia/Dubai', defaultReviewerId: null,
};
const cycle = {
  id: 'c1', drawingId: 'd1', revisionId: 'r1', status: 'UNDER_REVIEW', origin: 'upload', holdKind: null, holdReason: null, holdClarification: null,
  consultantStatus: 'APPROVED_WITH_COMMENTS', submittedBy: 'u2', submittedByName: 'Dana DC', submittedAt: '2026-12-24T08:00:00Z', submissionNote: null,
  slaDueAt: '2026-12-25T08:00:00Z', firstDispositionAt: null, responsibleReviewerId: 'u1', responsibleReviewerName: 'Tariq TM', closedAt: null, closedReason: null, createdAt: '2026-12-24T08:00:00Z',
};
const action = (status: string) => ({
  id: 'a1', commentId: 'cm1', drawingId: 'd1', drawingNumber: 'A-101', revisionId: 'r1', revisionNumber: '01', cycleId: 'c1', status,
  responsibleDiscipline: 'Electrical', assignedTo: null, assignedToName: null, assignedByName: null, assignedAt: null, instructions: null, dueDate: null,
  requiresDrawingChange: false, requiresExternalApproval: false, externalApprovalStatus: 'NOT_REQUIRED', externalApprovalRef: null, responseText: null, justification: null,
  rectifiedBy: null, rectifiedByName: null, rectifiedAt: null, verifiedBy: null, verifiedByName: null, verifiedAt: null, evidence: [],
});
const review = (actionStatus: string) => ({
  drawingId: 'd1', documentCategory: 'SITE_DRAWING', currentRevisionId: 'r1', m4ReleaseStatus: 'UNDER_REVIEW', cycle,
  comments: [{ id: 'cm1', commentRef: 'CC-0001', scope: 'drawing', packageLabel: null, appliesToEntirePackage: false, originalText: 'Cable tray clashes with duct at grid C4.',
    pageRef: null, locationRef: null, discipline: 'Electrical', requiredAction: null, createdByName: 'Dana DC', createdAt: '2026-12-24T08:00:00Z', affectedCount: 1, closedCount: 0, resolved: false, actions: [action(actionStatus)] }],
  releases: [], events: [], activeRelease: null, canReview: true, canSubmit: true, settings,
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><EngineeringReviewPanel projectId="p" drawingId="d1" drawingNumber="A-101" revisionNumber="01" /><ConfirmHost /></QueryClientProvider>);
}

describe('EngineeringReviewPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
    api.getEdarPeople.mockResolvedValue({ reviewers: [], engineers: [] });
  });

  it('shows the consultant status and the M4 status separately, and blocks release while an action is open', async () => {
    api.getDrawingReview.mockResolvedValue(review('OPEN'));
    renderIt();
    expect(await screen.findByText(/Consultant: Code B: Approved with comments/)).toBeInTheDocument();
    expect(screen.getByText('Under Engineering Review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Release for construction/i })).toBeDisabled();
  });

  it.each([[true], [false]])('offers consultant comments only to people who may add: %s', async (add) => {
    getDocumentPermissions.mockResolvedValue({ add, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
    api.getDrawingReview.mockResolvedValue(review('OPEN'));
    renderIt();
    await screen.findByText('Under Engineering Review');
    await vi.waitFor(() => expect(screen.queryAllByRole('button', { name: 'Add consultant comments' })).toHaveLength(add ? 1 : 0));
  });

  it('releases after the reviewer confirms, once every action is closed', async () => {
    api.getDrawingReview.mockResolvedValue(review('VERIFIED'));
    api.releaseDrawing.mockResolvedValue({ ...review('VERIFIED'), m4ReleaseStatus: 'RELEASED' });
    renderIt();
    const btn = await screen.findByRole('button', { name: /Release for construction/i });
    expect(btn).toBeEnabled();
    await userEvent.click(btn);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/green M4 ENGINEERING RELEASED stamp/);
    await userEvent.click(screen.getAllByRole('button', { name: 'Release for construction' }).at(-1)!);
    expect(api.releaseDrawing).toHaveBeenCalledWith('p', 'd1');
  });
});
