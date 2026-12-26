import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { RouteLoading } from './RouteLoading';

afterEach(() => { document.getElementById('prerender')?.remove(); });

describe('RouteLoading', () => {
  it('keeps a public page\'s prerendered copy on screen while its code loads', () => {
    const copy = document.createElement('div');
    copy.id = 'prerender';
    copy.innerHTML = '<h1>Book a demo</h1>';
    document.body.prepend(copy);
    const { container } = render(<RouteLoading />);
    expect(container.textContent).toBe('');
  });

  it('shows the loading screen when there is no prerendered copy', () => {
    const { container } = render(<RouteLoading />);
    expect(container.textContent).toContain('Loading');
  });
});
