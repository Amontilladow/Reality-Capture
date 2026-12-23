import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import GuestMeetingPage from './GuestMeetingPage';
import { getGuestInvitation, guestJoinMeeting } from '../../lib/api/meetings.api';

vi.mock('../../lib/api/meetings.api', () => ({ getGuestInvitation: vi.fn(), guestJoinMeeting: vi.fn() }));
vi.mock('../../components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('../../components/meetings/MeetingRoom', () => ({ default: () => <div>In the room</div> }));

function renderPage() {
  return renderWithProviders(<GuestMeetingPage />, { route: '/meet/guest/tok1', path: '/meet/guest/:token' });
}

beforeEach(() => {
  vi.clearAllMocks();
  document.head.innerHTML = '';
});

describe('GuestMeetingPage', () => {
  it('keeps the guest link out of search engines and referrers', () => {
    vi.mocked(getGuestInvitation).mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText('Opening…')).toBeInTheDocument();
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    expect(document.head.querySelector('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  });

  it('shows an invalid or expired link', async () => {
    vi.mocked(getGuestInvitation).mockRejectedValue(new Error('This invitation has expired'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('This invitation has expired');
  });

  it('says when meetings are unavailable', async () => {
    vi.mocked(getGuestInvitation).mockResolvedValue({ title: 'Site walk', available: false, expiresAt: '2027-01-01T00:00:00Z' } as never);
    renderPage();
    expect(await screen.findByRole('status')).toHaveTextContent('Video meetings are not available right now.');
  });

  it('requires a name, then joins as a guest', async () => {
    vi.mocked(getGuestInvitation).mockResolvedValue({ title: 'Site walk', available: true, expiresAt: '2027-01-01T00:00:00Z' } as never);
    vi.mocked(guestJoinMeeting).mockResolvedValue({ serverUrl: 'wss://lk', token: 't', displayName: 'Hadi' } as never);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Site walk' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your name'), 'H');
    await user.click(screen.getByRole('button', { name: 'Join as guest' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please enter your name.');
    expect(guestJoinMeeting).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Your name'), 'adi ');
    await user.click(screen.getByRole('button', { name: 'Join as guest' }));
    await waitFor(() => expect(guestJoinMeeting).toHaveBeenCalledWith('tok1', 'Hadi'));
    expect(await screen.findByText('In the room')).toBeInTheDocument();
    expect(screen.getByText('Joined as Hadi')).toBeInTheDocument();
  });

  it('shows a join error from the server', async () => {
    vi.mocked(getGuestInvitation).mockResolvedValue({ title: 'Site walk', available: true, expiresAt: '2027-01-01T00:00:00Z' } as never);
    vi.mocked(guestJoinMeeting).mockRejectedValue(new Error('The host turned this link off'));
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText('Your name'), 'Hadi');
    await user.click(screen.getByRole('button', { name: 'Join as guest' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The host turned this link off');
  });
});
