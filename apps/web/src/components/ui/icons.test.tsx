import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import * as Icons from './icons';

const strokeIcons = [
  'EditIcon', 'TrashIcon', 'UploadIcon', 'PlusIcon', 'ChevronLeftIcon', 'ArrowLeftIcon', 'SearchIcon',
  'PaperclipIcon', 'CheckIcon', 'BuildingIcon', 'LevelIcon',
] as const;

describe('icons', () => {
  it.each(strokeIcons)('%s draws a hidden 24px stroke svg with default size and stroke', (name) => {
    const Icon = Icons[name];
    const { container } = render(<Icon />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('class', 'w-4 h-4');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('stroke-width', '2');
    expect(svg.querySelectorAll('path, circle, rect').length).toBeGreaterThan(0);
  });

  it('passes className and strokeWidth through', () => {
    const { container } = render(<Icons.CheckIcon className="w-6 h-6 text-success" strokeWidth={1.5} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('class', 'w-6 h-6 text-success');
    expect(svg).toHaveAttribute('stroke-width', '1.5');
  });

  it('each stroke icon draws a different shape', () => {
    const shapes = strokeIcons.map((name) => {
      const Icon = Icons[name];
      return render(<Icon />).container.querySelector('svg')!.innerHTML;
    });
    expect(new Set(shapes).size).toBe(strokeIcons.length);
  });

  it('DotsIcon defaults to w-5 h-5 and accepts a className', () => {
    const a = render(<Icons.DotsIcon />).container.querySelector('svg')!;
    expect(a).toHaveAttribute('class', 'w-5 h-5');
    expect(a).toHaveAttribute('aria-hidden', 'true');
    const b = render(<Icons.DotsIcon className="w-3 h-3" />).container.querySelector('svg')!;
    expect(b).toHaveAttribute('class', 'w-3 h-3');
  });
});
