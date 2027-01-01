import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { useAuthStore } from '../../store/auth.store';
import MeetingDetailPage from './MeetingDetailPage';
import * as mt from '../../lib/api/meetings.api';
import { getAssignableMembers } from '../../lib/api/projects.api';
import { pick } from '../../test/pick';

vi.mock('../../lib/api/meetings.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/meetings.api')>()),
  createMeetingInvitation: vi.fn(), endMeeting: vi.fn(), inviteMeetingMembers: vi.fn(), getMeeting: vi.fn(), joinMeeting: vi.fn(),
  removeMeetingParticipant: vi.fn(), revokeMeetingInvitation: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ getAssignableMembers: vi.fn() }));
vi.mock('../../components/meetings/MeetingRoom', () => ({ default: () => <div>Room</div> }));

const future = new Date(Date.now() + 86_400_000).toISOString();
const meeting = {
  id: 'mt1', title: 'YBV weekly', description: 'MEP coordination', status: 'live', joinCode: 'ABC-123', isHost: true, isStanding: false,
  scheduledFor: null, startedAt: null, durationSeconds: null,
  invitations: [
    { id: 'inv1', label: 'Client engineer', expiresAt: future, revokedAt: null, useCount: 2 },
    { id: 'inv2', label: null, expiresAt: future, revokedAt: '2026-12-01', useCount: 0 },
  ],
  participants: [
    { id: 'pa1', displayName: 'Moe', isHost: true, kind: 'member', joinedAt: '2026-12-22', leftAt: null, removedAt: null },
    { id: 'pa2', displayName: 'Hadi', isHost: false, kind: 'guest', joinedAt: '2026-12-22', leftAt: null, removedAt: null },
  ],
};

function renderPage() {
  return renderWithProviders(<MeetingDetailPage />, {
    route: '/projects/p1/meetings/mt1?join=1', path: '/projects/:projectId/meetings/:meetingId',
    extraRoutes: { '/projects/:projectId/meetings': <div>Meetings list</div> },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'u-me' } as never });
  vi.mocked(mt.getMeeting).mockResolvedValue(meeting as never);
  vi.mocked(getAssignableMembers).mockResolvedValue([
    { userId: 'u-me', firstName: 'Moe', lastName: '', email: 'moe@m4.test', role: 'engineering_manager' },
    { userId: 'u2', firstName: 'Ali', lastName: 'Hamad', email: 'ali@m4.test', role: 'site_engineer' },
    { userId: 'u3', firstName: '', lastName: '', email: 'aws@m4.test', role: null },
  ] as never);
});
afterEach(() => vi.restoreAllMocks());

describe('MeetingDetailPage', () => {
  it('shows a live meeting with the host join choices and participants', async () => {
    renderPage();
    expect(await screen.findByText('Live now · code ABC-123')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start / join meeting' })).toBeInTheDocument();
    expect(screen.getByText('MEP coordination')).toBeInTheDocument();
    const people = screen.getByRole('region', { name: 'People' });
    expect(within(people).getByText(/Host · In the room/)).toBeInTheDocument();
    expect(within(people).getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
  });

  it('notifies chosen colleagues, never listing the host', async () => {
    vi.mocked(mt.inviteMeetingMembers).mockResolvedValue({ invited: 1, skippedUserIds: ['x'] } as never);
    const user = userEvent.setup();
    renderPage();
    const section = await screen.findByRole('region', { name: 'Invite colleagues' });
    expect(await within(section).findByText('Ali Hamad')).toBeInTheDocument();
    expect(within(section).queryByText('Moe')).not.toBeInTheDocument();
    await user.type(within(section).getByLabelText('Find a person'), 'aws');
    expect(within(section).queryByText('Ali Hamad')).not.toBeInTheDocument();
    await user.click(within(section).getByRole('checkbox'));
    await user.click(within(section).getByRole('button', { name: 'Notify 1 selected' }));
    await waitFor(() => expect(mt.inviteMeetingMembers).toHaveBeenCalledWith('mt1', ['u3']));
    expect(await within(section).findByRole('status')).toHaveTextContent('1 colleague was notified; 1 skipped (no access to this project).');
  });

  it('creates and copies a guest link and turns an active one off', async () => {
    vi.mocked(mt.createMeetingInvitation).mockResolvedValue({ token: 'gtok' } as never);
    vi.mocked(mt.revokeMeetingInvitation).mockResolvedValue({} as never);
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderPage();
    const section = await screen.findByRole('region', { name: 'Invite guests' });
    expect(within(section).getByText(/Turned off/)).toBeInTheDocument();
    await user.type(within(section).getByLabelText('Who is it for (optional)'), ' Consultant ');
    await pick(user, within(section).getByLabelText('Link works for'), '3 days');
    await user.click(within(section).getByRole('button', { name: 'Create guest link' }));
    await waitFor(() => expect(mt.createMeetingInvitation).toHaveBeenCalledWith('mt1', { expiresInHours: 72, label: 'Consultant' }));
    const link = await within(section).findByLabelText('Guest link');
    expect(link).toHaveValue(`${window.location.origin}/m/gtok`);
    await user.click(within(section).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/m/gtok`);
    expect(await within(section).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(mt.revokeMeetingInvitation).toHaveBeenCalledWith('mt1', 'inv1'));
  });

  it('removes a participant and reports errors', async () => {
    vi.mocked(mt.removeMeetingParticipant).mockRejectedValue(new Error('Already left'));
    const user = userEvent.setup();
    renderPage();
    const people = await screen.findByRole('region', { name: 'People' });
    await user.click(within(people).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mt.removeMeetingParticipant).toHaveBeenCalledWith('mt1', 'pa2'));
    expect(await screen.findByText('Already left')).toBeInTheDocument();
  });

  it('ends the meeting for everyone after confirmation', async () => {
    vi.mocked(mt.joinMeeting).mockResolvedValue({ serverUrl: 's', token: 't', displayName: 'Moe' } as never);
    vi.mocked(mt.endMeeting).mockResolvedValue({} as never);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Start / join meeting' }));
    await user.click(await screen.findByRole('button', { name: 'End for everyone' }));
    expect(window.confirm).toHaveBeenCalledWith('End this meeting for everyone? Guest links will stop working.');
    await waitFor(() => expect(mt.endMeeting).toHaveBeenCalledWith('mt1'));
    expect(await screen.findByText('Meetings list')).toBeInTheDocument();
  });

  it('shows an ended meeting with its duration and no host tools', async () => {
    vi.mocked(mt.getMeeting).mockResolvedValue({ ...meeting, status: 'ended', startedAt: '2026-12-20T08:00:00Z', durationSeconds: 3900, participants: [] } as never);
    renderPage();
    expect(await screen.findByText('This meeting has ended.')).toBeInTheDocument();
    expect(screen.getByText(/1 h 5 min/)).toBeInTheDocument();
    expect(screen.getByText('Nobody has joined yet.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Invite guests' })).not.toBeInTheDocument();
  });

  it('shows a load error with a way back', async () => {
    vi.mocked(mt.getMeeting).mockRejectedValue(new Error('Meeting not found'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Meeting not found');
    expect(screen.getByRole('link', { name: 'Back to meetings' })).toHaveAttribute('href', '/projects/p1/meetings');
  });
});
