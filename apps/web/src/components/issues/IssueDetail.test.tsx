import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { IssueViewerActions } from '@engineeringos/types';
import { IssueDetail } from './IssueDetail';
import * as issuesApi from '../../lib/api/issues.api';

vi.mock('../../lib/api/issues.api', async (orig) => {
  const real = await orig<typeof import('../../lib/api/issues.api')>();
  const stubs = Object.fromEntries(Object.keys(real).filter((k) => typeof (real as Record<string, unknown>)[k] === 'function').map((k) => [k, vi.fn()]));
  return { ...real, ...stubs };
});
vi.mock('../../lib/api/projects.api', () => ({ getAssignableMembers: vi.fn().mockResolvedValue([]) }));
vi.mock('../../lib/api/captures.api', () => ({ listCaptures: vi.fn().mockResolvedValue({ data: [], meta: {} }) }));
// Panels with their own data needs; covered elsewhere.
vi.mock('../risk/RiskIntelligenceSection', () => ({ InlineRiskAssessment: () => null }));
vi.mock('../email/EmailHistoryList', () => ({ EmailHistoryList: () => null }));
vi.mock('../email/EmailComposerModal', () => ({ EmailComposerModal: () => null }));
vi.mock('../workspace/SaveButton', () => ({ SaveButton: () => null }));

const noActions: IssueViewerActions = { canSubmit: false, canVerify: false, canForward: false, canClose: false, isAssignee: false, isCreator: false };

function issue(status: string, viewerActions: Partial<IssueViewerActions>) {
  return {
    id: 'i1', issueNumber: 'TA-ISS-012', title: 'Cracked tile', status, priority: 'medium', type: 'defect',
    createdBy: 'creator', createdByName: 'Cara', assignedTo: 'assignee', assignedToName: 'Ash',
    deadline: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    viewerActions: { ...noActions, ...viewerActions },
  };
}

function renderDetail() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <IssueDetail projectId="p1" issueId="i1" onBack={vi.fn()} onEdit={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('IssueDetail workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(issuesApi.getActivities).mockResolvedValue([]);
    vi.mocked(issuesApi.listPendingIssueReminders).mockResolvedValue([]);
    vi.mocked(issuesApi.getIssueEvidence).mockResolvedValue([]);
  });

  it('offers no workflow step to a viewer the server grants none', async () => {
    vi.mocked(issuesApi.getIssue).mockResolvedValue(issue('under_review', {}) as never);
    renderDetail();
    expect(await screen.findByText('Cracked tile')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /submit for verification/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^resolved$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /forward \/ reassign/i })).toBeNull();
  });

  it('lets the assignee submit a corrective action once it says enough', async () => {
    vi.mocked(issuesApi.getIssue).mockResolvedValue(issue('under_review', { canSubmit: true, isAssignee: true }) as never);
    vi.mocked(issuesApi.submitCorrectiveAction).mockResolvedValue({} as never);
    renderDetail();
    const submit = await screen.findByRole('button', { name: /submit for verification/i });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Corrective action taken'), { target: { value: '  Replaced the tile  ' } });
    fireEvent.change(screen.getByLabelText('Additional comment'), { target: { value: '   ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(issuesApi.submitCorrectiveAction).toHaveBeenCalledWith('p1', 'i1', { action: 'Replaced the tile', comment: undefined }));
  });

  it('lets the creator resolve, or reopen only with a reason', async () => {
    vi.mocked(issuesApi.getIssue).mockResolvedValue(issue('pending_verification', { canVerify: true, isCreator: true }) as never);
    vi.mocked(issuesApi.verifyIssue).mockResolvedValue({} as never);
    renderDetail();
    fireEvent.click(await screen.findByRole('button', { name: /^reopen$/i }));
    const reopen = screen.getByRole('button', { name: /reopen with this reason/i });
    expect(reopen).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for reopening'), { target: { value: 'Grout still cracked' } });
    fireEvent.click(reopen);
    await waitFor(() => expect(issuesApi.verifyIssue).toHaveBeenCalledWith('p1', 'i1', { decision: 'reopen', comment: 'Grout still cracked' }));
  });

  it('resolves without a comment when the creator accepts the work', async () => {
    vi.mocked(issuesApi.getIssue).mockResolvedValue(issue('pending_verification', { canVerify: true, isCreator: true }) as never);
    vi.mocked(issuesApi.verifyIssue).mockResolvedValue({} as never);
    renderDetail();
    fireEvent.click(await screen.findByRole('button', { name: /^resolved$/i }));
    await waitFor(() => expect(issuesApi.verifyIssue).toHaveBeenCalledWith('p1', 'i1', { decision: 'resolve', comment: undefined }));
  });
});
