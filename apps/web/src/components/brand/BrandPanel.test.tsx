import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandPanel } from './BrandPanel';

// Regression: the panel's content layer is a later, positioned sibling that spans the whole panel, so a
// theme toggle without its own stacking order sat underneath it and could not be clicked on the sign-in
// page at desktop sizes (confirmed in a real browser: the topmost element at the toggle was the chip block).
describe('BrandPanel theme toggle', () => {
  it('sits above the content layer so it receives clicks', () => {
    render(<BrandPanel />);
    const disc = screen.getByRole('button', { name: /Switch to (light|dark) mode/ }).closest('div.absolute');
    expect(disc).not.toBeNull();
    expect(disc!.className).toMatch(/\bz-10\b/);
  });

  it('has no hover tooltip bubble (it was clipped by the panel) but keeps its accessible name', () => {
    render(<BrandPanel />);
    const btn = screen.getByRole('button', { name: /Switch to (light|dark) mode/ });
    expect(btn).toBeTruthy();
    expect(btn.closest('[role="tooltip"]')).toBeNull();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('renders no toggle when asked not to', () => {
    render(<BrandPanel showThemeToggle={false} />);
    expect(screen.queryByRole('button', { name: /Switch to/ })).toBeNull();
  });
});
