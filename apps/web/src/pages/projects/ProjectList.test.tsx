import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProjectList from './ProjectList';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../lib/api/projects.api', () => ({ listProjects: vi.fn(async () => ({ data: [], meta: {} })) }));
const owner = vi.hoisted(() => ({ isOwner: false }));
const getSubscription = vi.hoisted(() => vi.fn(async () => ({ plan: { tier: 'enterprise' }, usage: {} })));
vi.mock('../../lib/api/subscription.api', () => ({ getSubscription }));
vi.mock('../../lib/api/platform-owner.api', () => ({ getPlatformOwnerStatus: vi.fn(async () => ({ isOwner: owner.isOwner, engineeringToolsPublic: false })) }));
vi.mock('../../components/billing/SubscriptionBanner', () => ({ SubscriptionBanner: () => <div>Plan card</div> }));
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

describe('ProjectList: plan and usage card', () => {
  beforeEach(() => { setRole('super_admin'); owner.isOwner = false; getSubscription.mockClear(); });

  it('the Platform Owner sees the plan card', async () => {
    owner.isOwner = true;
    renderPage();
    expect(await screen.findByText('Plan card')).toBeTruthy();
    expect(getSubscription).toHaveBeenCalled();
  });

  it.each(['super_admin', 'company_admin', 'project_manager', 'engineering_manager'])('%s who is not the Platform Owner never sees it or asks for it', async (role) => {
    setRole(role);
    renderPage();
    await screen.findByText(/no projects yet|not been added to a project yet/i);
    expect(screen.queryByText('Plan card')).toBeNull();
    expect(getSubscription).not.toHaveBeenCalled();
  });
});
