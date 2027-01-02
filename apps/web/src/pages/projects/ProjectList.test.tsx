import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProjectList from './ProjectList';
import { useAuthStore } from '../../store/auth.store';

const projectRows = vi.hoisted(() => ({ data: [] as unknown[] }));
vi.mock('../../lib/api/projects.api', () => ({ listProjects: vi.fn(async () => ({ data: projectRows.data, meta: {} })) }));
const owner = vi.hoisted(() => ({ isOwner: false }));
const getSubscription = vi.hoisted(() => vi.fn(async () => ({ plan: { tier: 'enterprise' }, usage: {} })));
vi.mock('../../lib/api/subscription.api', () => ({ getSubscription }));
vi.mock('../../lib/api/platform-owner.api', () => ({ getPlatformOwnerStatus: vi.fn(async () => ({ isOwner: owner.isOwner, engineeringToolsPublic: false })) }));
vi.mock('../../components/billing/SubscriptionBanner', () => ({ SubscriptionBanner: () => <div>Plan card</div> }));
vi.mock('../../components/overview/CompanyExecutiveBriefing', () => ({ CompanyExecutiveBriefing: () => null }));
vi.mock('../../components/projects/CreateProjectModal', () => ({ CreateProjectModal: () => null }));

function renderPage(path = '/projects') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><ProjectList /></MemoryRouter>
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
    await screen.findByText('No projects yet');
    expect(screen.queryByText('Plan card')).toBeNull();
    expect(getSubscription).not.toHaveBeenCalled();
  });
});

describe('ProjectList: the Reality Capture icon', () => {
  beforeEach(() => { setRole('super_admin'); projectRows.data = []; });

  it('sits with the other app icons, with its tooltip, and opens the project list to pick a project', async () => {
    renderPage();
    const icon = await screen.findByRole('link', { name: 'Reality Capture' });
    expect(icon).toHaveAttribute('title', 'Reality Capture');
    expect(icon).toHaveAttribute('href', '/projects?open=reality');
    expect(icon.querySelector('img')).toHaveAttribute('src', '/reality-tile.png');
    expect(icon.querySelector('[role=img][aria-label=REALITY]')).not.toBeNull(); // the REALITY lettering, like NEXUS
  });

  it('is not offered to outside parties', async () => {
    setRole('client_representative');
    renderPage();
    await screen.findByText(/not been added to a project yet/i);
    expect(screen.queryByRole('link', { name: 'Reality Capture' })).toBeNull();
  });

  it('opened from the icon, each project opens at its Reality Capture page, and New project stays', async () => {
    projectRows.data = [{ id: 'p1', name: 'YBV', status: 'active' }];
    renderPage('/projects?open=reality');
    const door = await screen.findByRole('link', { name: /enter project ybv/i });
    expect(door).toHaveAttribute('href', '/projects/p1/reality');
    expect(screen.getByRole('heading', { name: 'Reality Capture' })).toBeInTheDocument();
    expect(screen.getByText('Choose a project to start capturing, or create a new one.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'NEXUS' })).toBeNull(); // its own screen, not the app icons again
    expect(screen.getAllByRole('button', { name: /new project/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Back to projects' })).toHaveAttribute('href', '/projects');
  });

  it('on the normal list, each project opens at its overview', async () => {
    projectRows.data = [{ id: 'p1', name: 'YBV', status: 'active' }];
    renderPage();
    expect(await screen.findByRole('link', { name: /enter project ybv/i })).toHaveAttribute('href', '/projects/p1');
  });
});
