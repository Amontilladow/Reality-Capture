import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PendingApproval from './PendingApproval';
import { useAuthStore } from '../store/auth.store';

let me = { pendingApproval: true, companyRole: 'client_representative', requestedCompanyRole: 'bim_coordinator' };
const refreshAccessToken = vi.fn(async () => 'new-token');
vi.mock('../lib/api/auth.api', () => ({ fetchMe: vi.fn(async () => me), logout: vi.fn() }));
vi.mock('../lib/api/client', () => ({ refreshAccessToken: () => refreshAccessToken() }));

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/pending-approval']}>
        <Routes>
          <Route path="/pending-approval" element={<PendingApproval />} />
          <Route path="/projects" element={<div>projects home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('PendingApproval', () => {
  beforeEach(() => {
    refreshAccessToken.mockClear();
    useAuthStore.setState({ user: { id: 'u', email: 'a@x.co', companyId: 'c', companyRole: 'client_representative', firstName: 'A', lastName: 'B', pendingApproval: true } as never });
  });

  it('stays on the waiting screen while the account is still pending', async () => {
    me = { pendingApproval: true, companyRole: 'client_representative', requestedCompanyRole: 'bim_coordinator' };
    renderPage();
    expect(await screen.findByText(/awaiting approval/i)).toBeInTheDocument();
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.pendingApproval).toBe(true);
  });

  it('once approved, refreshes the session, clears the stale pending flag and moves on', async () => {
    me = { pendingApproval: false, companyRole: 'bim_coordinator', requestedCompanyRole: undefined as never };
    renderPage();
    expect(await screen.findByText('projects home')).toBeInTheDocument();
    expect(refreshAccessToken).toHaveBeenCalled();
    await waitFor(() => expect(useAuthStore.getState().user).toMatchObject({ pendingApproval: false, companyRole: 'bim_coordinator' }));
  });
});
