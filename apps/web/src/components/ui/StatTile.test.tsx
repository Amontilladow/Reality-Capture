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
  it('keeps a long label on one line', () => {
    render(<StatTile label="Pending confirmation" value={0} />);
    expect(screen.getByText('Pending confirmation')).toHaveClass('whitespace-nowrap', 'truncate');
  });
});
