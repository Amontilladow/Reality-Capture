import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Every workforce API call resolves to a harmless empty value; the page itself is real.
vi.mock('../lib/api/workforce.api', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const empty = { activities: [], factors: {}, score: 0, connected: false, monitoringLevel: 'standard', selfViewEnabled: true, screenshotEnabled: false, windowTitleEnabled: false, retentionDays: 30, items: [] };
  return Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn(async () => (/^(list|getMyTeam|getMyShifts|getMyAbsences)/.test(k) ? [] : { ...empty })) : v]));
});
vi.mock('../lib/api/projects.api', () => ({ listProjects: vi.fn(async () => []) }));
vi.mock('../lib/api/users.api', () => ({ listUsers: vi.fn(async () => []) }));
vi.mock('../lib/hooks/use-theme-colors', () => ({ useThemeColors: () => ({}) }));

import WorkforcePage from './WorkforcePage';

const open = (url: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><WorkforcePage /></MemoryRouter>
    </QueryClientProvider>,
  );

describe('Workforce page after the Google Calendar OAuth return', () => {
  it.each([
    ['connected', 'Google Calendar connected.'],
    ['declined', 'Google Calendar connection was declined.'],
    ['failed', 'Could not connect Google Calendar. Please try again.'],
  ])('?calendar=%s shows the outcome immediately (schedule tab opens by itself)', async (outcome, message) => {
    open(`/projects/workforce?calendar=${outcome}`);
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('without the parameter the page opens on the activity tab and shows no outcome', async () => {
    open('/projects/workforce');
    await screen.findByText(/Workforce/);
    expect(screen.queryByText(/Google Calendar connected\./)).toBeNull();
  });
});
