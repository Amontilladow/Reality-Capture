import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Card } from './Card';

describe('Card', () => {
  it('renders the header, actions, body and footer', () => {
    const { container } = render(
      <Card title="Open RFIs" actions={<button>Export</button>} footer={<span>3 overdue</span>} tickFrame className="col-span-2">
        <p>Body</p>
      </Card>,
    );
    expect(screen.getByRole('heading', { name: 'Open RFIs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(screen.getByText('3 overdue')).toBeInTheDocument();
    expect(container.firstChild).toHaveClass('panel', 'tick-frame', 'col-span-2');
  });

  it('omits the header and footer when not given', () => {
    const { container } = render(<Card><p>Only body</p></Card>);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(container.firstChild).not.toHaveClass('tick-frame');
    expect(container.firstChild?.childNodes).toHaveLength(1);
  });
});
