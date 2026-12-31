import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RfiDetailPage from './RfiDetailPage';
import * as rfisApi from '../../lib/api/rfis.api';
import * as projectsApi from '../../lib/api/projects.api';
import { useAuthStore } from '../../store/auth.store';
import { getProjectAccess } from '../../lib/api/project-access.api';
import { PROJECT_CAPABILITIES, type ProjectCapabilities } from '@engineeringos/types';

vi.mock('../../lib/api/rfis.api', async (orig) => {
  const real = await orig<typeof import('../../lib/api/rfis.api')>();
  const stubs = Object.fromEntries(Object.keys(real).filter((k) => typeof (real as Record<string, unknown>)[k] === 'function').map((k) => [k, vi.fn()]));
  return { ...real, ...stubs };
});
vi.mock('../../lib/api/projects.api', async (orig) => {
  const real = await orig<typeof import('../../lib/api/projects.api')>();
  const stubs = Object.fromEntries(Object.keys(real).filter((k) => typeof (real as Record<string, unknown>)[k] === 'function').map((k) => [k, vi.fn()]));
  return { ...real, ...stubs };
});
vi.mock('../../lib/api/audit.api', () => ({ getProjectActivity: vi.fn().mockResolvedValue([]) }));
// Heavy panels with their own data needs; covered by their own tests.
vi.mock('../../components/risk/RiskIntelligenceSection', () => ({ InlineRiskAssessment: () => null }));
vi.mock('../../components/email/EmailHistoryList', () => ({ EmailHistoryList: () => null }));
vi.mock('../../components/email/EmailComposerModal', () => ({ EmailComposerModal: () => null }));
vi.mock('../../components/rfis/RfiExternalAccessPanel', () => ({ RfiExternalAccessPanel: () => <div>external access panel</div> }));
vi.mock('../../components/workspace/SaveButton', () => ({ SaveButton: () => null }));

const baseRfi = {
  id: 'r1', rfiNumber: 'P-RFI-007', subject: 'Slab edge detail', status: 'submitted', priority: 'high',
  discipline: 'structural', question: '<p>Which rebar?</p>', answer: null, createdBy: 'author', createdByName: 'Author',
  assignedToName: null, dueDate: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  costImpactLevel: 'no', timeImpactLevel: 'no', drawingImpactLevel: 'no', raisedByOrganizationSlot: 'main_contractor',
};

function renderPage(role: string | null) {
  vi.mocked(projectsApi.getMembers).mockResolvedValue((role ? [{ userId: 'me', role, firstName: 'Me', email: 'me@x.co' }] : []) as never);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/rfis/r1']}>
        <Routes><Route path="/projects/:projectId/rfis/:rfiId" element={<RfiDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RfiDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: 'me', companyRole: 'project_engineer' } as never, accessToken: 't', isHydrated: true });
    vi.mocked(rfisApi.getRfi).mockResolvedValue(baseRfi as never);
    vi.mocked(rfisApi.getRfiComments).mockResolvedValue([]);
    vi.mocked(rfisApi.getRfiAttachments).mockResolvedValue([]);
    vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'Tower A' } as never);
    vi.mocked(projectsApi.getPermissionGrants).mockResolvedValue([]);
    vi.mocked(projectsApi.getOrganizations).mockResolvedValue([]);
  });

  it('shows the RFI read-only to a plain project member', async () => {
    // The server says this member may change nothing here.
    vi.mocked(getProjectAccess).mockResolvedValueOnce(Object.fromEntries(PROJECT_CAPABILITIES.map((c) => [c, false])) as ProjectCapabilities);
    renderPage('engineer');
    expect(await screen.findByText('Slab edge detail')).toBeInTheDocument();
    expect(screen.getByText(/No comments yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^respond$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /external access/i })).toBeNull();
  });

  it('gives a project lead the workflow, delete and external-access controls', async () => {
    renderPage('project_lead');
    // jsdom has the phone layout, so the panel sits behind its fold.
    fireEvent.click(await screen.findByRole('button', { name: /external access/i }));
    expect(screen.getByText('external access panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument();
    // An empty answer cannot be sent.
    expect(screen.getByRole('button', { name: /^respond$/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /request clarification/i })).toBeInTheDocument();
  });

  it('sends a drafted answer that was loaded with the RFI', async () => {
    vi.mocked(rfisApi.getRfi).mockResolvedValue({ ...baseRfi, answer: '<p>Use T16 at 150.</p>' } as never);
    vi.mocked(rfisApi.respondToRfi).mockResolvedValue({} as never);
    renderPage('project_lead');
    const respond = await screen.findByRole('button', { name: /^respond$/i });
    await waitFor(() => expect(respond).toBeEnabled());
    fireEvent.click(respond);
    await waitFor(() => expect(rfisApi.respondToRfi).toHaveBeenCalledWith('p1', 'r1', '<p>Use T16 at 150.</p>'));
    await waitFor(() => expect(rfisApi.getRfi).toHaveBeenCalledTimes(2));
  });

  it('says so when the RFI does not exist', async () => {
    vi.mocked(rfisApi.getRfi).mockResolvedValue(undefined as never);
    renderPage('engineer');
    expect(await screen.findByText('RFI not found.')).toBeInTheDocument();
  });

  it('posts a trimmed comment without an organization tag', async () => {
    vi.mocked(rfisApi.addRfiComment).mockResolvedValue({} as never);
    renderPage('engineer');
    await screen.findByText('Slab edge detail');
    fireEvent.change(screen.getByPlaceholderText('Add a comment…'), { target: { value: '  See grid C  ' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => expect(rfisApi.addRfiComment).toHaveBeenCalledWith('p1', 'r1', { body: 'See grid C', organizationSlot: undefined }));
  });
});
