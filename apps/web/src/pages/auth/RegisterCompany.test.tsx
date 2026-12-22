import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RegisterCompany from './RegisterCompany';
import * as authApi from '../../lib/api/auth.api';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../lib/api/auth.api', () => ({ registerCompany: vi.fn(), login: vi.fn() }));

const TOKEN = 'a'.repeat(40);

function renderPage(url = '/register-company') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/register-company" element={<RegisterCompany />} />
          <Route path="/projects" element={<div>Projects home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const field = (label: RegExp) => screen.getByLabelText(label);

function fill(v: Partial<Record<'token' | 'company' | 'first' | 'last' | 'email' | 'pw' | 'confirm', string>> = {}) {
  const values = { token: TOKEN, company: 'Acme Contracting LLC', first: 'Muna', last: 'Saleh', email: ' muna@acme.ae ', pw: 'longpassword', confirm: 'longpassword', ...v };
  fireEvent.change(field(/invitation token/i), { target: { value: values.token } });
  fireEvent.change(field(/^company name/i), { target: { value: values.company } });
  fireEvent.change(field(/first name/i), { target: { value: values.first } });
  fireEvent.change(field(/last name/i), { target: { value: values.last } });
  fireEvent.change(field(/work email/i), { target: { value: values.email } });
  fireEvent.change(field(/^password/i), { target: { value: values.pw } });
  fireEvent.change(field(/confirm password/i), { target: { value: values.confirm } });
}

describe('RegisterCompany', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ accessToken: null, user: null });
  });

  it('prefills the invitation token from ?invite=', () => {
    renderPage(`/register-company?invite=${TOKEN}`);
    expect(field(/invitation token/i)).toHaveValue(TOKEN);
  });

  it('derives the web name from the company name until it is edited by hand', async () => {
    renderPage();
    fireEvent.change(field(/^company name/i), { target: { value: '  Acme Contracting & Sons LLC!' } });
    await waitFor(() => expect(field(/company web name/i)).toHaveValue('acme-contracting-sons-llc'));
    fireEvent.change(field(/company web name/i), { target: { value: 'acme' } });
    fireEvent.change(field(/^company name/i), { target: { value: 'Something else' } });
    expect(field(/company web name/i)).toHaveValue('acme');
  });

  it('validates the token, web name and passwords', async () => {
    renderPage();
    fill({ token: 'short', pw: 'longpassword', confirm: 'nope-nope' });
    fireEvent.change(field(/company web name/i), { target: { value: 'Bad Name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByText('That does not look like a valid token')).toBeInTheDocument();
    expect(screen.getByText('Lowercase letters, numbers and hyphens only')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(authApi.registerCompany).not.toHaveBeenCalled();
  });

  it('requires a token and a 3-character web name', async () => {
    renderPage();
    fill({ token: '', company: 'AB' });
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByText('An invitation token is required')).toBeInTheDocument();
    expect(screen.getByText('At least 3 characters')).toBeInTheDocument();
  });

  it('registers with trimmed values, signs in and opens projects', async () => {
    vi.mocked(authApi.registerCompany).mockResolvedValue({} as never);
    vi.mocked(authApi.login).mockResolvedValue({ tokens: { accessToken: 'tok' }, user: { id: 'u1' } } as never);
    renderPage();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByText('Projects home')).toBeInTheDocument();
    expect(authApi.registerCompany).toHaveBeenCalledWith({
      companyName: 'Acme Contracting LLC', slug: 'acme-contracting-llc', adminEmail: 'muna@acme.ae',
      adminFirstName: 'Muna', adminLastName: 'Saleh', adminPassword: 'longpassword', inviteToken: TOKEN,
    });
    expect(authApi.login).toHaveBeenCalledWith({ email: 'muna@acme.ae', password: 'longpassword' });
    expect(useAuthStore.getState().accessToken).toBe('tok');
  });

  it('shows the server error and does not sign in', async () => {
    vi.mocked(authApi.registerCompany).mockRejectedValue(new Error('That web name is taken'));
    renderPage();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByText('That web name is taken')).toBeInTheDocument();
    expect(authApi.login).not.toHaveBeenCalled();
  });
});
