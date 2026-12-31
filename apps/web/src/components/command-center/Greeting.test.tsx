import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Greeting } from './Greeting';
import { greetingFor } from './time';
import { useAuthStore } from '../../store/auth.store';

vi.mock('./hooks', () => ({ usePreferences: () => ({ hour12: false, timeZone: 'Asia/Dubai' }) }));

describe('Greeting', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('greets by the hour', () => {
    expect([5, 11, 12, 17, 18, 2].map(greetingFor)).toEqual(['Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening']);
  });

  it("follows the person's time zone and changes by itself", () => {
    vi.setSystemTime(new Date('2026-12-31T07:59:58Z')); // 11:59:58 in Dubai
    useAuthStore.setState({ user: { firstName: 'Omar' } as never });
    render(<Greeting />);
    expect(screen.getByText(/Good morning/)).toHaveTextContent('Good morning, Omar');
    expect(screen.getByRole('time')).toHaveTextContent(/^11:59/);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByText(/Good afternoon/)).toBeInTheDocument();
    expect(screen.getByRole('time')).toHaveTextContent(/^12:00/);
  });

  it('greets without a name when there is none', () => {
    useAuthStore.setState({ user: null });
    render(<Greeting />);
    expect(screen.getByText(/^Good (morning|afternoon|evening)$/)).toBeInTheDocument();
  });
});
