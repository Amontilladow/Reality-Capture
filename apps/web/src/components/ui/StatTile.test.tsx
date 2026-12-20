import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatTile } from './StatTile';

// User test 19 Dec 2026: counts reached the page as strings ("2"), so sums
// such as Completion read "1000%". Tiles read every value as a number.
describe('StatTile', () => {
  it('shows a count that arrives as text as a number, with its tone', () => {
    render(<StatTile label="Overdue" value={'3' as unknown as number} tone="danger" />);
    expect(screen.getByText('3')).toHaveClass('text-danger');
  });
  // Redesign (20 Dec 2026): a long label is shown in full, wrapping to a
  // second line, and every label keeps two lines of room so the figures in
  // a row of tiles stay level.
  it('shows a long label in full, with room for two lines', () => {
    render(<StatTile label="Revision activity (7d)" value={0} />);
    const label = screen.getByText('Revision activity (7d)');
    expect(label).not.toHaveClass('truncate');
    expect(label).not.toHaveClass('whitespace-nowrap');
    expect(label.parentElement).toHaveClass('min-h-8');
  });
});
