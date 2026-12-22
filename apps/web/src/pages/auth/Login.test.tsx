import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Login from './Login';
import * as authApi from '../../lib/api/auth.api';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../lib/api/auth.api', () => ({ login: vi.fn() }));

function renderLogin(state?: unknown) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[{ pathname: '/login', state }]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/projects" element={<div>Projects home</div>} />
          <Route path="/projects/p9/rfis" element={<div>RFI list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const user = { id: 'u1', email: 'a@m4.ae' };

describe('Login', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ accessToken: null, user: null });
  });

  it('shows required-field errors and does not call the API', async () => {
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('signs in, stores the session and goes to /projects by default', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ tokens: { accessToken: 'tok' }, user } as never);
    renderLogin();
    fireEvent.change(screen.getByPlaceholderText('you@company.com'), { target: { value: 'a@m4.ae' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Projects home')).toBeInTheDocument();
    expect(vi.mocked(authApi.login).mock.calls[0][0]).toEqual({ email: 'a@m4.ae', password: 'secret' });
    expect(useAuthStore.getState().accessToken).toBe('tok');
    expect(useAuthStore.getState().user).toEqual(user);
  });

  it('returns to the page the user came from', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ tokens: { accessToken: 'tok' }, user } as never);
    renderLogin({ from: { pathname: '/projects/p9/rfis' } });
    fireEvent.change(screen.getByPlaceholderText('you@company.com'), { target: { value: 'a@m4.ae' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('RFI list')).toBeInTheDocument();
  });

  it('shows the server error and keeps the user on the form', async () => {
    vi.mocked(authApi.login).mockRejectedValue(new Error('Invalid email or password'));
    renderLogin();
    fireEvent.change(screen.getByPlaceholderText('you@company.com'), { target: { value: 'a@m4.ae' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).not.toBeDisabled());
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('links to password reset, signup and company registration', () => {
    renderLogin();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Register with your invitation' })).toHaveAttribute('href', '/register-company');
  });
});
