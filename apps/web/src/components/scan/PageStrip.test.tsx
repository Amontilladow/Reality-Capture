import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PageStrip } from './PageStrip';

const pages = [{ id: 'a', thumb: 'data:,' }, { id: 'b', thumb: 'data:,' }];

describe('PageStrip', () => {
  it('leaves Enter to the button, so a keyboard user can select a page', () => {
    render(<PageStrip pages={pages} selectedId="a" disabled={false} onSelect={vi.fn()} onReorder={vi.fn()} />);
    const second = screen.getByRole('button', { name: 'Page 2' });
    expect(fireEvent.keyDown(second, { key: 'Enter', code: 'Enter' })).toBe(true); // false = default prevented
  });

  it('does not change the page while the scan is busy', () => {
    const onSelect = vi.fn();
    render(<PageStrip pages={pages} selectedId="a" disabled onSelect={onSelect} onReorder={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(onSelect).not.toHaveBeenCalled();
  });
});
