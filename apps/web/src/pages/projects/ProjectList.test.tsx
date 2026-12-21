import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProjectList from './ProjectList';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../lib/api/projects.api', () => ({ listProjects: vi.fn(async () => ({ data: [], meta: {} })) }));
vi.mock('../../lib/api/subscription.api', () => ({ getSubscription: vi.fn(async () => ({})) }));
vi.mock('../../components/billing/SubscriptionBanner', () => ({ SubscriptionBanner: () => null }));
vi.mock('../../components/overview/CompanyExecutiveBriefing', () => ({ CompanyExecutiveBriefing: () => null }));
vi.mock('../../components/projects/CreateProjectModal', () => ({ CreateProjectModal: () => null }));

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><ProjectList /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const setRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'u', email: 'a@x.co', companyId: 'c', companyRole, firstName: 'A', lastName: 'B', pendingApproval: false } as never });

describe('ProjectList: creating a project', () => {
  beforeEach(() => setRole('super_admin'));

  it('a super admin sees New project', async () => {
    renderPage();
    expect((await screen.findAllByRole('button', { name: /new project/i })).length).toBeGreaterThan(0);
  });

  it.each(['company_admin', 'engineering_manager', 'bim_coordinator', 'client_representative'])('%s does not see New project', async (role) => {
    setRole(role);
    renderPage();
    await screen.findByText(/not been added to a project yet/i);
    expect(screen.queryByRole('button', { name: /new project/i })).toBeNull();
  });
});
