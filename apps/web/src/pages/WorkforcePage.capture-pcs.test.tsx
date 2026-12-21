import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../lib/api/workforce.api', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const empty = { activities: [], byApplication: [], byActivityType: [], byProject: [], totalSeconds: 0, factors: {}, score: 0, connected: false, monitoringLevel: 'standard', selfViewEnabled: true, screenshotEnabled: false, windowTitleEnabled: false, retentionDays: 30 };
  return Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn(async () => (/^(list|getMyTeam|getMyShifts|getMyAbsences|getMyScreenshots)/.test(k) ? [] : { ...empty })) : v]));
});
vi.mock('../lib/api/projects.api', () => ({ listProjects: vi.fn(async () => []) }));
vi.mock('../lib/api/users.api', () => ({ listUsers: vi.fn(async () => []) }));
vi.mock('../lib/hooks/use-theme-colors', () => ({ useThemeColors: () => ({}) }));

import WorkforcePage from './WorkforcePage';
import { useAuthStore } from '../store/auth.store';

describe('Workforce page for the super admin', () => {
  it('explains that nothing is captured until a PC is enrolled, and offers the Capture PCs tab', async () => {
    useAuthStore.setState({ user: { id: 'owner', companyId: 'c', companyRole: 'super_admin' } as never });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/projects/workforce']}><WorkforcePage /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/No PC is enrolled yet, so no activity or screenshots can be recorded/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a PC' })).toBeTruthy();
    expect(screen.getAllByText('Capture PCs').length).toBeGreaterThan(0);
  });
});
