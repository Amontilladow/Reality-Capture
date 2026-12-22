import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { RichTextEditor, isRichTextEmpty } from './RichTextEditor';

describe('isRichTextEmpty', () => {
  it('treats empty strings and empty paragraphs as empty', () => {
    expect(isRichTextEmpty('')).toBe(true);
    expect(isRichTextEmpty('<p></p>')).toBe(true);
    expect(isRichTextEmpty('<p> </p><p></p>  ')).toBe(true);
  });
  it('treats any content as not empty', () => {
    expect(isRichTextEmpty('<p>Hi</p>')).toBe(false);
    expect(isRichTextEmpty('<ul><li><p></p></li></ul>')).toBe(false);
  });
});

describe('RichTextEditor', () => {
  it('renders the given HTML with a formatting toolbar when editable', async () => {
    const { container } = render(<RichTextEditor value="<p>Hello <strong>site</strong></p>" onChange={vi.fn()} />);
    await waitFor(() => expect(container.querySelector('.rte-content')).not.toBeNull());
    expect(screen.getByText('site').tagName).toBe('STRONG');
    for (const title of ['Bold', 'Italic', 'Heading', 'Subheading', 'Bullet list', 'Numbered list']) {
      expect(screen.getByTitle(title)).toBeInTheDocument();
    }
    expect(container.querySelector('.rte-content')).toHaveAttribute('contenteditable', 'true');
  });

  it('hides the toolbar and is not editable when read-only', async () => {
    const { container } = render(<RichTextEditor value="<p>Answer</p>" readOnly />);
    await waitFor(() => expect(screen.getByText('Answer')).toBeInTheDocument());
    expect(screen.queryByTitle('Bold')).not.toBeInTheDocument();
    expect(container.querySelector('.rte-content')).toHaveAttribute('contenteditable', 'false');
  });

  it('follows a new value prop without echoing it through onChange', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<RichTextEditor value="<p>First</p>" onChange={onChange} />);
    await waitFor(() => expect(screen.getByText('First')).toBeInTheDocument());
    rerender(<RichTextEditor value="<p>Second</p>" onChange={onChange} />);
    await waitFor(() => expect(screen.getByText('Second')).toBeInTheDocument());
    expect(screen.queryByText('First')).not.toBeInTheDocument();
    // the prop-driven change is not echoed back as a user edit
    expect(onChange).not.toHaveBeenCalledWith('<p>Second</p>');
  });

  it('shows the placeholder on an empty document', async () => {
    const { container } = render(<RichTextEditor value="" placeholder="Describe the query" onChange={vi.fn()} />);
    await waitFor(() => expect(container.querySelector('[data-placeholder="Describe the query"]')).not.toBeNull());
  });
});
