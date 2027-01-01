import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ getProjectJoinRequests: vi.fn(), decideProjectJoinRequest: vi.fn(async () => ({ id: 'r1', status: 'approved' })) }));
vi.mock('../../lib/api/projects.api', () => api);
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'error' }));

import { ProjectJoinRequestsSection } from './ProjectJoinRequestsSection';
import { pick } from '../../test/pick';

function renderIt() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ProjectJoinRequestsSection projectId="p1" /></QueryClientProvider>);
}

describe('ProjectJoinRequestsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getProjectJoinRequests.mockResolvedValue([{ id: 'r1', userId: 'u1', requestedAt: '2026-12-22T00:00:00Z', firstName: 'Ali', lastName: 'Rateb', email: 'ali@acme.test', companyRole: 'bim_coordinator' }]);
  });

  it('shows nothing when nobody has asked', async () => {
    api.getProjectJoinRequests.mockResolvedValue([]);
    const { container } = renderIt();
    await waitFor(() => expect(api.getProjectJoinRequests).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('approves with the role the approver picked', async () => {
    renderIt();
    expect(await screen.findByText('Ali Rateb')).toBeInTheDocument();
    await pick(userEvent, screen.getByLabelText(/project role for ali@acme.test/i), /site.engineer/i);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.decideProjectJoinRequest).toHaveBeenCalledWith('p1', 'r1', { approve: true, role: 'site_engineer' }));
  });

  it('rejects without giving any role', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(api.decideProjectJoinRequest).toHaveBeenCalledWith('p1', 'r1', { approve: false }));
  });
});
