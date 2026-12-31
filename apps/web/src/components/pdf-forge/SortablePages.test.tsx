import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SortablePages } from './SortablePages';

describe('SortablePages', () => {
  it('lists the pages in order as options and picks one on click', () => {
    const onSelect = vi.fn();
    render(<SortablePages order={[2, 1, 3]} selected={0} onSelect={onSelect} onReorder={vi.fn()} />);
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['2', '1', '3']);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveAttribute('aria-roledescription', 'draggable page');
    fireEvent.click(options[2]);
    expect(onSelect).toHaveBeenCalledWith(2);
  });
});
