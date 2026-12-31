import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AnswerText } from './AnswerText';

describe('AnswerText', () => {
  it('shows "* item" lines as one list, between the paragraphs around it', () => {
    const { container } = render(<AnswerText text={'Released:\n\n*   S-101 (Revision 02)\n\n- S-102\n\nThe others are **not** released.'} />);
    expect(screen.getAllByRole('list')).toHaveLength(1);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['S-101 (Revision 02)', 'S-102']);
    expect([...container.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Released:', 'The others are not released.']);
    expect(screen.getByText('not').tagName).toBe('STRONG');
  });

  it('leaves plain text, numbers and markup-like text as written', () => {
    const { container } = render(<AnswerText text={'1. First\n2. <b>x</b>\nP0059-K00555 - 3 * 4'} />);
    expect(container.textContent).toBe('1. First\n2. <b>x</b>\nP0059-K00555 - 3 * 4');
    expect(container.querySelector('b, ul')).toBeNull();
  });
});
