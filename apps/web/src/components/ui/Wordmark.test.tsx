import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Wordmark } from './LogoMark';

describe('Wordmark', () => {
  it('names itself M4OS for screen readers and draws the Horizon artwork', () => {
    const { container } = render(<p>by <Wordmark /></p>);
    expect(screen.getByRole('img', { name: 'M4OS' })).toBeTruthy();
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 646 100');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('gives each copy its own gold gradient id, so two marks on one page never clash', () => {
    const { container } = render(<div><Wordmark /><Wordmark /></div>);
    const ids = [...container.querySelectorAll('linearGradient')].map((g) => g.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});
