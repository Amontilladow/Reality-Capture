import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TrendBadge } from './TrendBadge';

describe('TrendBadge', () => {
  it('reads a fall in risk as good news', () => {
    render(<TrendBadge pct={-12.4} goodWhen="down" period="over 7 days" />);
    const badge = screen.getByText(/Down 12% over 7 days/);
    expect(badge.className).toContain('text-ok');
  });

  it('reads a rise in risk as bad news', () => {
    render(<TrendBadge pct={8} goodWhen="down" />);
    expect(screen.getByText(/Up 8%/).className).toContain('text-danger');
  });

  it('says no change for zero or null', () => {
    render(<TrendBadge pct={null} goodWhen="up" />);
    expect(screen.getByText('No change')).toBeInTheDocument();
  });
});
