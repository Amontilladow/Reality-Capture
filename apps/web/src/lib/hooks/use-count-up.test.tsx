import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useCountUpOnView } from './use-count-up';

function Figure({ value }: { value: number | null }) {
  const [ref, shown] = useCountUpOnView<HTMLSpanElement>(value);
  return <span ref={ref}>{shown === null ? 'none' : shown}</span>;
}

describe('useCountUpOnView', () => {
  it('shows the final value at once where nothing can animate', () => {
    // jsdom has no IntersectionObserver, like an old browser: no count-up.
    render(<Figure value={42} />);
    expect(screen.getByText('42')).toBeInTheDocument();
  });

  it('passes null through', () => {
    render(<Figure value={null} />);
    expect(screen.getByText('none')).toBeInTheDocument();
  });

  it('follows a later change straight away', () => {
    const { rerender } = render(<Figure value={3} />);
    rerender(<Figure value={7} />);
    expect(screen.getByText('7')).toBeInTheDocument();
  });
});
