import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MyCalendarPage from './MyCalendarPage';
import * as hooks from '../../components/command-center/hooks';

const mocks = vi.hoisted(() => ({ update: vi.fn() }));
const TODAY = '2026-12-22'; // a Tuesday

vi.mock('../../components/command-center/hooks', async (orig) => ({
  ...(await orig<typeof import('../../components/command-center/hooks')>()),
  usePreferences: () => ({ hour12: false, timeZone: 'Asia/Dubai', prefs: { timezone: null }, update: mocks.update }),
  useToday: () => '2026-12-22',
  useAgenda: vi.fn(),
}));
vi.mock('../../components/command-center/MiniCalendar', () => ({
  MiniCalendar: ({ marks, onSelect, month }: { marks: Map<string, { open: number; overdue: boolean }>; onSelect: (d: string) => void; month: string }) => (
    <div data-testid="mini">
      <span>Month {month}</span>
      {[...marks.entries()].map(([d, mk]) => <span key={d}>Mark {d} open={mk.open} overdue={String(mk.overdue)}</span>)}
      <button onClick={() => onSelect('2026-12-24')}>Pick 24</button>
    </div>
  ),
}));
vi.mock('../../components/command-center/AgendaList', () => ({
  AgendaList: ({ items, empty, showDate }: { items: { key: string; title: string }[]; empty: string; showDate?: boolean }) => (
    <ul data-testid={showDate ? 'upcoming' : 'day-list'}>
      {items.length === 0 ? <li>{empty}</li> : items.map((i) => <li key={i.key}>{i.title}</li>)}
    </ul>
  ),
}));
vi.mock('../../components/workspace/TaskFormModal', () => ({
  TaskFormModal: ({ open, defaults }: { open: boolean; defaults: { kind: string; dueDate: string; projectId: string } }) =>
    open ? <div>Reminder form {defaults.kind} {defaults.dueDate} project={defaults.projectId}</div> : null,
}));
vi.mock('../../components/workspace/ConnectCalendar', () => ({ ConnectCalendar: () => null }));
vi.mock('../../components/command-center/TodayBoard', () => ({ TodayBoard: () => null }));
vi.mock('../../components/command-center/StickyNotes', () => ({ StickyNotes: () => <div>Sticky notes</div> }));
vi.mock('../../components/workspace/useCalendarReturnToast', () => ({ useCalendarReturnToast: () => {} }));

const item = (over: Record<string, unknown>) => ({
  key: String(over.title), id: 'i', source: 'issue', category: 'my_tasks', title: 'x', reference: null, date: TODAY, time: null, status: 'open', done: false, ...over,
});
const items = [
  item({ title: 'Pour slab', date: TODAY }),
  item({ title: 'Old RFI', date: '2026-12-21', reference: 'RFI-9' }),
  item({ title: 'Inspection WIR', date: '2026-12-24', category: 'inspections' }),
  item({ title: 'Finished task', date: '2026-12-26', done: true }),
];

function setAgenda(data: unknown, extra: Record<string, unknown> = {}) {
  vi.mocked(hooks.useAgenda).mockReturnValue({ data, isLoading: false, isError: false, ...extra } as never);
}

function renderPage(url = '/calendar') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/calendar" element={<MyCalendarPage />} />
        <Route path="/projects/:projectId/calendar" element={<MyCalendarPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MyCalendarPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAgenda({ meetingsAvailable: false, items, calendars: [] });
  });

  it('sets the clock format and keeps the time zone, inside a project too', () => {
    renderPage('/projects/p1/calendar');
    expect(screen.getByText('Sticky notes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use 12-hour clock' }));
    expect(mocks.update).toHaveBeenLastCalledWith({ clockFormat: '12h' });
    fireEvent.click(screen.getByRole('button', { name: 'Always use this time zone' }));
    expect(mocks.update).toHaveBeenLastCalledWith({ timezone: 'Asia/Dubai' });
  });

  it('shows the personal calendar for the month, with today\'s items, upcoming open items and day marks', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'My calendar' })).toBeInTheDocument();
    expect(screen.getByText('Times are shown in Asia/Dubai.')).toBeInTheDocument();
    expect(screen.getByText('Sticky notes')).toBeInTheDocument();
    expect(hooks.useAgenda).toHaveBeenLastCalledWith('2026-11-30', '2027-01-10', undefined);
    expect(within(screen.getByTestId('day-list')).getByText('Pour slab')).toBeInTheDocument();
    const upcoming = within(screen.getByTestId('upcoming'));
    expect(upcoming.getByText('Pour slab')).toBeInTheDocument();
    expect(upcoming.getByText('Inspection WIR')).toBeInTheDocument();
    expect(upcoming.queryByText('Old RFI')).toBeNull();
    expect(upcoming.queryByText('Finished task')).toBeNull();
    expect(screen.getByText('Mark 2026-12-21 open=1 overdue=true')).toBeInTheDocument();
    expect(screen.getByText('Mark 2026-12-22 open=1 overdue=false')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
  });

  it('hides meetings filter until a calendar is connected, and filters categories', () => {
    renderPage();
    expect(screen.queryByRole('button', { name: 'Meetings' })).toBeNull();
    expect(screen.getByText('Meetings: connect a calendar to see them')).toBeInTheDocument();
    const inspections = screen.getByRole('button', { name: 'Inspections' });
    expect(inspections).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(inspections);
    expect(inspections).toHaveAttribute('aria-pressed', 'false');
    expect(within(screen.getByTestId('upcoming')).queryByText('Inspection WIR')).toBeNull();
    fireEvent.click(inspections);
    expect(within(screen.getByTestId('upcoming')).getByText('Inspection WIR')).toBeInTheDocument();
  });

  it('offers the meetings filter and warns about a calendar that failed', () => {
    setAgenda({ meetingsAvailable: true, items: [], calendars: [{ provider: 'google_calendar', ok: false }, { provider: 'outlook_calendar', ok: true }] });
    renderPage();
    expect(screen.getByRole('button', { name: 'Meetings' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent("Couldn't reach Google Calendar just now");
    expect(within(screen.getByTestId('day-list')).getByText('Nothing on this day.')).toBeInTheDocument();
  });

  it('selects another day from the month', () => {
    renderPage();
    fireEvent.click(screen.getByText('Pick 24'));
    expect(within(screen.getByTestId('day-list')).getByText('Inspection WIR')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Today' })).toBeNull();
  });

  it('switches to week view with the Monday-to-Sunday range and steps a week', () => {
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'week' }));
    expect(screen.getByRole('radio', { name: 'week' })).toHaveAttribute('aria-checked', 'true');
    expect(hooks.useAgenda).toHaveBeenLastCalledWith('2026-12-21', '2026-12-27', undefined);
    expect(screen.queryByTestId('mini')).toBeNull();
    expect(screen.getByText('RFI-9')).toHaveClass('text-danger'); // overdue, shown by its reference
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(hooks.useAgenda).toHaveBeenLastCalledWith('2026-12-28', '2027-01-03', undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(hooks.useAgenda).toHaveBeenLastCalledWith('2026-12-21', '2026-12-27', undefined);
  });

  it('day view steps one day and moves the selection with it', () => {
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'day' }));
    expect(hooks.useAgenda).toHaveBeenLastCalledWith(TODAY, TODAY, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(hooks.useAgenda).toHaveBeenLastCalledWith('2026-12-21', '2026-12-21', undefined);
    expect(screen.queryByRole('heading', { name: 'Today' })).toBeNull();
  });

  it('starts on the ?date= day and opens the reminder form for the project', () => {
    renderPage('/projects/p1/calendar?date=2026-12-24');
    expect(screen.getByRole('heading', { name: 'Calendar' })).toBeInTheDocument();
    expect(hooks.useAgenda).toHaveBeenLastCalledWith('2026-11-30', '2027-01-10', 'p1');
    expect(within(screen.getByTestId('day-list')).getByText('Inspection WIR')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add reminder' }));
    expect(screen.getByText('Reminder form reminder 2026-12-24 project=p1')).toBeInTheDocument();
  });

  it('shows the load error and the loading state', () => {
    setAgenda(undefined, { isError: true });
    const { unmount } = renderPage();
    expect(screen.getByText("Couldn't load the calendar.")).toBeInTheDocument();
    unmount();
    setAgenda(undefined, { isLoading: true });
    renderPage();
    expect(within(screen.getByTestId('day-list')).getByText('Loading…')).toBeInTheDocument();
  });
});
