import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SelfSignup from './SelfSignup';
import * as authApi from '../../lib/api/auth.api';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../lib/api/auth.api', () => ({ selfSignup: vi.fn(), getSignupInfo: vi.fn() }));

function renderPage(url = '/signup') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/signup" element={<SelfSignup />} />
          <Route path="/pending-approval" element={<div>Waiting for approval</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const field = (label: RegExp) => screen.getByLabelText(label);

function fillValid(overrides: Partial<Record<string, string>> = {}) {
  const v = {
    code: '  7K2M9XQP ', org: 'AECOM', first: 'Ali', last: 'Hamad', email: 'ali@aecom.com', pw: 'longpassword', confirm: 'longpassword',
    ...overrides,
  };
  fireEvent.change(field(/company signup code/i), { target: { value: v.code } });
  fireEvent.change(field(/organization name/i), { target: { value: v.org } });
  fireEvent.change(field(/first name/i), { target: { value: v.first } });
  fireEvent.change(field(/last name/i), { target: { value: v.last } });
  fireEvent.change(field(/^email/i), { target: { value: v.email } });
  fireEvent.change(field(/^password/i), { target: { value: v.pw } });
  fireEvent.change(field(/confirm password/i), { target: { value: v.confirm } });
}

describe('SelfSignup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authApi.getSignupInfo).mockResolvedValue({ companyName: 'Older Co', locked: false });
    useAuthStore.setState({ accessToken: null, user: null });
  });

  it('prefills the signup code from ?code=', () => {
    renderPage('/signup?code=ABC123');
    expect(field(/company signup code/i)).toHaveValue('ABC123');
  });

  it('shows required-field messages and does not call the API', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Ask your company administrator for this code')).toBeInTheDocument();
    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(screen.getByText('Please confirm your password')).toBeInTheDocument();
    expect(authApi.selfSignup).not.toHaveBeenCalled();
  });

  it('checks minimum lengths and that the passwords match', async () => {
    renderPage();
    fillValid({ org: 'A', first: 'B', pw: 'short', confirm: 'different' });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('At least 12 characters', { selector: '[role="alert"]' })).toBeInTheDocument();
    expect(screen.getAllByText('Too short')).toHaveLength(2);
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(authApi.selfSignup).not.toHaveBeenCalled();
  });

  it('creates the account with a trimmed code and the default role, then waits for approval', async () => {
    vi.mocked(authApi.selfSignup).mockResolvedValue({ tokens: { accessToken: 'tok' }, user: { id: 'u1' } } as never);
    renderPage();
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Waiting for approval')).toBeInTheDocument();
    expect(authApi.selfSignup).toHaveBeenCalledWith({
      signupCode: '7K2M9XQP', organizationName: 'AECOM', firstName: 'Ali', lastName: 'Hamad',
      email: 'ali@aecom.com', password: 'longpassword', requestedRole: 'client_representative',
    });
    expect(useAuthStore.getState().accessToken).toBe('tok');
  });

  it('shows the server error', async () => {
    vi.mocked(authApi.selfSignup).mockRejectedValue(new Error('Invalid signup code'));
    renderPage();
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Invalid signup code')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' })).not.toBeDisabled());
  });

  describe('a company whose code is locked', () => {
    beforeEach(() => vi.mocked(authApi.getSignupInfo).mockResolvedValue({ companyName: 'Acme Builders', locked: true }));

    it('shows the company name read-only and no organization or position fields', async () => {
      renderPage('/signup?code=ACME2345');
      const company = await screen.findByLabelText('Company');
      expect(company).toHaveValue('Acme Builders');
      expect(company).toBeDisabled();
      expect(screen.queryByLabelText(/organization name/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/requested role/i)).not.toBeInTheDocument();
      expect(screen.getByText(/administrator will set your position/i)).toBeInTheDocument();
    });

    it('signs up with only the person’s own details', async () => {
      vi.mocked(authApi.selfSignup).mockResolvedValue({ tokens: { accessToken: 'a', refreshToken: 'r' }, user: { id: 'u', pendingApproval: true } } as never);
      renderPage('/signup?code=ACME2345');
      await screen.findByLabelText('Company');
      fireEvent.change(field(/first name/i), { target: { value: 'Ali' } });
      fireEvent.change(field(/last name/i), { target: { value: 'Rateb' } });
      fireEvent.change(field(/^email/i), { target: { value: 'ali@acme.test' } });
      fireEvent.change(field(/^password/i), { target: { value: 'longpassword' } });
      fireEvent.change(field(/confirm password/i), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(authApi.selfSignup).toHaveBeenCalled());
      const sent = vi.mocked(authApi.selfSignup).mock.calls[0][0];
      expect(sent).not.toHaveProperty('organizationName');
      expect(sent).not.toHaveProperty('requestedRole');
      expect(sent).toMatchObject({ signupCode: 'ACME2345', email: 'ali@acme.test' });
      expect(await screen.findByText('Waiting for approval')).toBeInTheDocument();
    });
  });
});
