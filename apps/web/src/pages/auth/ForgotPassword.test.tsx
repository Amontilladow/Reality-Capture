import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import ForgotPassword from './ForgotPassword';
import { forgotPassword } from '../../lib/api/auth.api';

vi.mock('../../lib/api/auth.api', () => ({ forgotPassword: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('ForgotPassword', () => {
  it('requires an email', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ForgotPassword />);
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Email is required')).toBeInTheDocument();
    expect(forgotPassword).not.toHaveBeenCalled();
  });

  it('sends the link and confirms without revealing whether the email exists', async () => {
    vi.mocked(forgotPassword).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithProviders(<ForgotPassword />);
    await user.type(screen.getByLabelText('Work email'), 'moe@m4.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(vi.mocked(forgotPassword).mock.calls[0][0]).toBe('moe@m4.test'));
    expect(await screen.findByText('Check your inbox')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });

  it('shows API errors', async () => {
    vi.mocked(forgotPassword).mockRejectedValue(new Error('Too many requests'));
    const user = userEvent.setup();
    renderWithProviders(<ForgotPassword />);
    await user.type(screen.getByLabelText('Work email'), 'moe@m4.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Too many requests')).toBeInTheDocument();
  });
});
