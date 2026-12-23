import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  listPlatformCompanies: vi.fn(),
  createPlatformCompany: vi.fn(),
  suspendPlatformCompany: vi.fn(async () => ({ id: 'c1', isActive: false })),
  reactivatePlatformCompany: vi.fn(async () => ({ id: 'c2', isActive: true })),
  regeneratePlatformCompanyCode: vi.fn(),
  reinvitePlatformSuperAdmin: vi.fn(),
}));
vi.mock('../../lib/api/platform-companies.api', () => api);
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'error' }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn(async () => true) }));

import PlatformCompaniesPage from './PlatformCompaniesPage';

const company = (o: Record<string, unknown>) => ({
  id: 'c1', name: 'Acme Builders', slug: 'acme-builders', isActive: true, createdAt: '2026-12-22T00:00:00Z', signupCode: 'ACME2345',
  planTier: 'professional', subscriptionStatus: 'active', trialEndsAt: null, currentPeriodEnd: '2027-06-30T00:00:00Z',
  activeUsers: 4, activeProjects: 2, superAdmins: 1, ...o,
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><PlatformCompaniesPage /></MemoryRouter></QueryClientProvider>);
}

describe('PlatformCompaniesPage (platform owner console)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listPlatformCompanies.mockResolvedValue([company({}), company({ id: 'c2', name: 'Dormant Co', isActive: false, signupCode: 'DORM2345', superAdmins: 0 })]);
  });

  it('lists companies with plan, counts and the company link, and warns when no super admin has accepted', async () => {
    renderIt();
    expect(await screen.findByText('Acme Builders')).toBeInTheDocument();
    expect(screen.getAllByText(/4 people · 2 projects/).length).toBe(2);
    expect(screen.getByText(/signup\?code=ACME2345/)).toBeInTheDocument();
    expect(screen.getByText(/No super admin has accepted the invitation yet/)).toBeInTheDocument();
    expect(screen.getByText('Suspended')).toBeInTheDocument();
  });

  it('creates a company from its name and the first super admin’s email, then shows the code', async () => {
    api.createPlatformCompany.mockResolvedValue({ id: 'c3', name: 'New Co', slug: 'new-co', signupCode: 'NEWC2345', superAdminEmail: 'boss@new.co', invitationSent: true });
    renderIt();
    const button = await screen.findByRole('button', { name: /create company and generate code/i });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Company name'), 'New Co');
    await userEvent.type(screen.getByLabelText(/first super admin/i), 'boss@new.co');
    await userEvent.click(button);
    await waitFor(() => expect(api.createPlatformCompany).toHaveBeenCalledWith(expect.objectContaining({ companyName: 'New Co', superAdminEmail: 'boss@new.co', planTier: 'enterprise' })));
    expect(await screen.findByText('NEWC2345')).toBeInTheDocument();
    expect(screen.getByText(/invitation was emailed to boss@new.co/)).toBeInTheDocument();
  });

  it('suspends a company only after confirming, and can switch one back on', async () => {
    renderIt();
    await screen.findByText('Acme Builders');
    const [suspend] = screen.getAllByRole('button', { name: 'Suspend' });
    await userEvent.click(suspend);
    await waitFor(() => expect(api.suspendPlatformCompany).toHaveBeenCalledWith('c1'));
    await userEvent.click(screen.getByRole('button', { name: 'Switch back on' }));
    await waitFor(() => expect(api.reactivatePlatformCompany).toHaveBeenCalledWith('c2'));
  });
});
