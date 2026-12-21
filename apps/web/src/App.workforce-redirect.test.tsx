import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('./lib/api/client', () => ({
  bootstrapSession: vi.fn(async () => {
    const { useAuthStore } = await import('./store/auth.store');
    useAuthStore.getState().setHydrated();
  }),
  apiErrorMessage: () => 'error',
}));
vi.mock('./components/layout/AppShell', () => ({ default: () => <Outlet />, AppShell: () => <Outlet /> }));
vi.mock('./pages/WorkforcePage', () => ({
  default: function WorkforceStub() {
    const [sp] = useSearchParams();
    const { pathname } = useLocation();
    return <div data-testid="workforce">{pathname}|{sp.get('calendar')}|{sp.get('provider')}</div>;
  },
}));
vi.mock('./pages/RequestsPage', () => ({
  default: function RequestsStub() {
    const { pathname } = useLocation();
    return <div data-testid="requests">{pathname}</div>;
  },
}));
vi.mock('./pages/auth/Login', () => ({
  default: function LoginStub() {
    const { state } = useLocation();
    const from = (state as { from?: { pathname: string; search: string } } | null)?.from;
    return <div data-testid="login">{from ? `${from.pathname}${from.search}` : 'none'}</div>;
  },
}));

import App from './App';
import { useAuthStore } from './store/auth.store';

const open = (url: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}><App /></MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ accessToken: null, user: null, isHydrated: false });
});

describe('Google Calendar OAuth return through the real App routes', () => {
  it.each(['connected', 'declined', 'failed'])('signed in: legacy /workforce?calendar=%s reaches the Workforce page with the outcome', async (outcome) => {
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', companyRole: 'super_admin' } as never, isHydrated: true });
    open(`/workforce?calendar=${outcome}`);
    expect((await screen.findByTestId('workforce')).textContent).toBe(`/projects/workforce|${outcome}|`);
  });

  it('signed in: the redirect the API now emits (/projects/workforce) works directly', async () => {
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', companyRole: 'super_admin' } as never, isHydrated: true });
    open('/projects/workforce?calendar=connected');
    expect((await screen.findByTestId('workforce')).textContent).toBe('/projects/workforce|connected|');
  });

  it('keeps every query parameter and the hash through the legacy redirect', async () => {
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', companyRole: 'super_admin' } as never, isHydrated: true });
    open('/workforce?calendar=connected&provider=google_calendar#panel');
    expect((await screen.findByTestId('workforce')).textContent).toBe('/projects/workforce|connected|google_calendar');
  });

  it('signed out: goes to /login and remembers the Workforce page with its outcome, so it is not lost', async () => {
    open('/workforce?calendar=connected');
    expect((await screen.findByTestId('login')).textContent).toBe('/projects/workforce?calendar=connected');
  });
});

describe('Requests link works both inside and outside a project', () => {
  it.each(['/projects/requests', '/projects/11111111-1111-1111-1111-111111111111/requests'])('signed in: %s opens the Requests page, not the home screen', async (url) => {
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', companyRole: 'engineering_manager' } as never, isHydrated: true });
    open(url);
    expect((await screen.findByTestId('requests')).textContent).toBe(url);
  });
});
