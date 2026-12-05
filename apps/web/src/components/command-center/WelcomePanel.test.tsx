import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WelcomePanel } from './WelcomePanel';

const update = vi.hoisted(() => vi.fn());
vi.mock('./hooks', () => ({
  usePreferences: () => ({ timeZone: 'Asia/Dubai', hour12: false, prefs: { timezone: 'Asia/Dubai', reminderLeadMinutes: 15 }, update }),
  useAgenda: () => ({ isLoading: false, isError: false, data: { items: [] } }),
  dayMarks: () => ({}),
}));
vi.mock('./MiniCalendar', () => ({ MiniCalendar: () => null }));
vi.mock('./AgendaList', () => ({ AgendaList: () => null }));
vi.mock('../workspace/ConnectCalendar', () => ({ ConnectCalendar: () => null }));

describe('WelcomePanel reminder lead time', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the saved lead time and saves a change', async () => {
    render(<MemoryRouter><WelcomePanel subtitle="x" onAddTask={() => undefined} /></MemoryRouter>);
    const select = screen.getByRole('combobox', { name: 'Reminder lead time for timed items' });
    expect(select).toHaveValue('15');
    await userEvent.selectOptions(select, '30');
    expect(update).toHaveBeenCalledWith({ reminderLeadMinutes: 30 });
  });

  it('turns reminders off with null', async () => {
    render(<MemoryRouter><WelcomePanel subtitle="x" onAddTask={() => undefined} /></MemoryRouter>);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reminder lead time for timed items' }), 'Off');
    expect(update).toHaveBeenCalledWith({ reminderLeadMinutes: null });
  });
});
