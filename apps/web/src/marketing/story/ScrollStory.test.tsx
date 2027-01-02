import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ScrollStory } from './ScrollStory';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const current = () => document.querySelector('li[data-active] h3')?.textContent;

describe('ScrollStory', () => {
  it('is a plain section with all four steps when the screen is too short to pin', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    render(<ScrollStory />);
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
    expect(document.querySelector('[data-live]')).toBeNull();
  });

  it('moves through the steps as the pinned section scrolls', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { fn(); return 0; });
    let top = 0;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top, height: window.innerHeight + 1000 }) as DOMRect);
    render(<ScrollStory />);
    expect(current()).toContain('Capture');
    for (const [scrolled, label] of [[300, 'Coordinate'], [600, 'Resolve'], [2000, 'Report']] as const) {
      top = -scrolled;
      act(() => { window.dispatchEvent(new Event('scroll')); });
      expect(current()).toContain(label);
    }
  });
});
