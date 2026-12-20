import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { LogoMark } from './LogoMark';

describe('LogoMark', () => {
  it('renders the emblem image inside its tile', () => {
    render(<LogoMark className="w-8 h-8" />);
    const img = screen.getByAltText('M4OS');
    expect(img).toHaveAttribute('src', '/branding/m4os-emblem.webp');
    expect(img.parentElement).toHaveClass('emblem', 'w-8', 'h-8');
  });

  // Live 20 Dec 2026: a percentage padding on the light-theme tile was
  // measured against the header's width, so the tile grew and the emblem
  // disappeared. The tile itself must never take a percentage padding.
  it('never pads the emblem tile by a percentage', () => {
    const css = readFileSync(path.resolve(__dirname, '../../index.css'), 'utf8');
    for (const block of css.matchAll(/\.emblem\s*\{([^}]*)\}/g)) {
      expect(block[1]).not.toMatch(/padding[^;]*%/);
    }
  });
});
