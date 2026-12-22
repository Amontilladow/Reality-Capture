import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MeetingsPage from './MeetingsPage';
import * as api from '../../lib/api/meetings.api';

vi.mock('../../lib/api/meetings.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/meetings.api')>()),
  getMeetingsStatus: vi.fn(), listMeetings: vi.fn(), createMeeting: vi.fn(), openProjectRoom: vi.fn(), findMeetingByCode: vi.fn(),
}));

function Where() {
  const loc = useLocation();
  return <div>At {loc.pathname}{loc.search}</div>;
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/meetings']}>
        <Routes>
          <Route path="/projects/:projectId/meetings" element={<MeetingsPage />} />
          <Route path="/projects/:projectId/meetings/:id" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const iso = (daysFromNow: number) => new Date(Date.now() + daysFromNow * 86_400_000).toISOString();
const m = (over: Record<string, unknown>) => ({
  id: 'x', title: 'T', status: 'scheduled', isStanding: false, liveCount: 0, participantCount: 0, durationSeconds: null,
  hostName: null, startedAt: null, scheduledFor: null, createdAt: iso(-1), ...over,
});

describe('MeetingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getMeetingsStatus).mockResolvedValue({ configured: true });
    vi.mocked(api.listMeetings).mockResolvedValue([]);
  });

  it('shows empty sections and an empty project room', async () => {
    renderPage();
    expect(await screen.findByText('No meeting is running.')).toBeInTheDocument();
    expect(screen.getByText('Nothing scheduled.')).toBeInTheDocument();
    expect(screen.getByText(/Nobody is in it now/)).toBeInTheDocument();
    expect(api.listMeetings).toHaveBeenCalledWith({ projectId: 'p1' });
  });

  it('groups meetings into live, upcoming (sorted) and history, moving a missed meeting to history', async () => {
    vi.mocked(api.listMeetings).mockResolvedValue([
      m({ id: 'room', title: 'Room', isStanding: true, status: 'live', liveCount: 3 }),
      m({ id: 'l', title: 'Live sync', status: 'live', liveCount: 2, hostName: 'Moe', startedAt: iso(0) }),
      m({ id: 'u2', title: 'Later one', scheduledFor: iso(5) }),
      m({ id: 'u1', title: 'Sooner one', scheduledFor: iso(2) }),
      m({ id: 'missed', title: 'Missed one', scheduledFor: iso(-3) }),
      m({ id: 'e', title: 'Done one', status: 'ended', participantCount: 4, durationSeconds: 3900 }),
    ] as never);
    renderPage();
    const live = await screen.findByRole('region', { name: 'Live now' });
    expect(within(live).getByText('Live sync')).toBeInTheDocument();
    expect(within(live).getByText('2 in the room')).toBeInTheDocument();
    expect(within(live).getByText(/Host Moe/)).toBeInTheDocument();
    expect(within(live).queryByText('Room')).toBeNull();
    const upcoming = screen.getByRole('region', { name: 'Upcoming' });
    const titles = within(upcoming).getAllByText(/one$/).map((n) => n.textContent);
    expect(titles).toEqual(['Sooner one', 'Later one']);
    const history = screen.getByRole('region', { name: 'History' });
    expect(within(history).getByText('Missed one')).toBeInTheDocument();
    expect(within(history).getByText('4 joined')).toBeInTheDocument();
    expect(within(history).getByText(/1 h 5 min/)).toBeInTheDocument();
    expect(screen.getByText(/3 in the room now\./)).toBeInTheDocument();
    expect(within(live).getByRole('link')).toHaveAttribute('href', '/projects/p1/meetings/l');
  });

  it('warns and disables starting when video is not configured', async () => {
    vi.mocked(api.getMeetingsStatus).mockResolvedValue({ configured: false });
    renderPage();
    expect(await screen.findByRole('status')).toHaveTextContent(/not switched on/);
    expect(screen.getByRole('button', { name: 'Open project room' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Start now' })).toBeDisabled();
  });

  it('opens the project room and joins it', async () => {
    vi.mocked(api.openProjectRoom).mockResolvedValue(m({ id: 'room1' }) as never);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Open project room' }));
    expect(await screen.findByText('At /projects/p1/meetings/room1?join=1')).toBeInTheDocument();
    expect(api.openProjectRoom).toHaveBeenCalledWith('p1');
  });

  it('starts a meeting now with a default title', async () => {
    vi.mocked(api.createMeeting).mockResolvedValue(m({ id: 'new1' }) as never);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }));
    expect(await screen.findByText('At /projects/p1/meetings/new1?join=1')).toBeInTheDocument();
    expect(api.createMeeting).toHaveBeenCalledWith({ projectId: 'p1', title: 'Project meeting', scheduledFor: undefined });
  });

  it('schedules a meeting for later and stays on the page', async () => {
    vi.mocked(api.createMeeting).mockResolvedValue(m({ id: 'new2' }) as never);
    renderPage();
    const schedule = screen.getByRole('button', { name: 'Schedule' });
    expect(schedule).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '  Weekly  ' } });
    fireEvent.change(screen.getByLabelText(/Schedule for later/), { target: { value: '2027-01-05T09:30' } });
    fireEvent.click(schedule);
    await waitFor(() => expect(api.createMeeting).toHaveBeenCalledWith({
      projectId: 'p1', title: 'Weekly', scheduledFor: new Date('2027-01-05T09:30').toISOString(),
    }));
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue(''));
    expect(screen.queryByText(/^At /)).toBeNull();
  });

  it('finds a meeting by code, and shows the error for a bad code', async () => {
    vi.mocked(api.findMeetingByCode).mockRejectedValueOnce(new Error('No meeting with that code'));
    renderPage();
    const find = screen.getByRole('button', { name: 'Find meeting' });
    expect(find).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Meeting code'), { target: { value: 'bad-code' } });
    fireEvent.click(find);
    expect(await screen.findByRole('alert')).toHaveTextContent('No meeting with that code');
    vi.mocked(api.findMeetingByCode).mockResolvedValueOnce({ meetingId: 'm7' });
    fireEvent.click(find);
    expect(await screen.findByText('At /projects/p1/meetings/m7')).toBeInTheDocument();
    expect(api.findMeetingByCode).toHaveBeenLastCalledWith('bad-code');
  });

  it('shows a load error', async () => {
    vi.mocked(api.listMeetings).mockRejectedValue(new Error('Server down'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Server down');
  });
});
