import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const status = vi.hoisted(() => ({ enabled: true }));
vi.mock('../../lib/api/mail.api', () => ({ getMailStatus: () => Promise.resolve({ enabled: status.enabled }) }));
import { InboxSwitch } from './InboxSwitch';

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><InboxSwitch /></MemoryRouter></QueryClientProvider>);
}

// User test 19 Dec 2026: one inbox for Mail and Messages.
describe('InboxSwitch', () => {
  it('moves between team messages and email, marking the current one', async () => {
    status.enabled = true;
    renderAt('/mail');
    expect(await screen.findByRole('link', { name: 'Email' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Team messages' })).toHaveAttribute('href', '/projects/messages');
  });
  it('shows nothing while the Mail Centre is off', async () => {
    status.enabled = false;
    const { container } = renderAt('/projects/messages');
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });
});
