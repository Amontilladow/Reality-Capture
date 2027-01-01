import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import ResetPassword from './ResetPassword';
import { resetPassword } from '../../lib/api/auth.api';

vi.mock('../../lib/api/auth.api', () => ({ resetPassword: vi.fn() }));

function renderPage(route = '/reset-password?token=tok123') {
  return renderWithProviders(<ResetPassword />, { route, path: '/reset-password', extraRoutes: { '/login': <div>Sign in page</div> } });
}

beforeEach(() => vi.clearAllMocks());

describe('ResetPassword', () => {
  it('explains a link without a token', () => {
    renderPage('/reset-password');
    expect(screen.getByText('Invalid link')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  it('validates length and matching passwords', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.type(screen.getByLabelText('Confirm password'), 'other');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('At least 12 characters')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('resets with the token and returns to sign in', async () => {
    vi.mocked(resetPassword).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('New password'), 'Str0ngPass!23');
    await user.type(screen.getByLabelText('Confirm password'), 'Str0ngPass!23');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith({ token: 'tok123', newPassword: 'Str0ngPass!23' }));
    expect(await screen.findByText('Sign in page')).toBeInTheDocument();
  });

  it('shows an expired-token error', async () => {
    vi.mocked(resetPassword).mockRejectedValue(new Error('Reset link has expired'));
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('New password'), 'Str0ngPass!23');
    await user.type(screen.getByLabelText('Confirm password'), 'Str0ngPass!23');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('Reset link has expired')).toBeInTheDocument();
  });
});
