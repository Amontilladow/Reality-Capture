import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrendAreaChart } from './TrendAreaChart';

const points = [
  { date: '2026-12-20T00:00:00Z', value: 12 },
  { date: '2026-12-21T00:00:00Z', value: 10 },
  { date: '2026-12-22T00:00:00Z', value: 9 },
];

describe('TrendAreaChart', () => {
  it('asks for more history with fewer than two readings', () => {
    render(<TrendAreaChart title="Risk index" unit="risk index" points={points.slice(0, 1)} />);
    expect(screen.getByText(/Not enough history yet/)).toBeInTheDocument();
  });

  it('describes the whole series for assistive tech', () => {
    render(<TrendAreaChart title="Risk index" unit="risk index" points={points} />);
    expect(screen.getByRole('img', { name: 'Risk index' })).toHaveAccessibleDescription(/3 readings .*12 to 9 risk index/);
  });

  it('reads each day with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<TrendAreaChart title="Risk index" unit="risk index" points={points} />);
    await user.tab();
    await user.keyboard('{ArrowLeft}');
    // The first key lands on the latest reading; the next steps back a day.
    expect(screen.getByRole('status')).toHaveTextContent('9');
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('status')).toHaveTextContent('10');
  });
});
