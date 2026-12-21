import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AcceptInvitation from './AcceptInvitation';

let position: string | null = 'bim_coordinator';
vi.mock('../../lib/api/auth.api', () => ({
  getInvitation: vi.fn(async () => ({ email: 'a@x.co', position })),
  acceptInvitation: vi.fn(),
}));

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/accept-invitation?token=t']}><AcceptInvitation /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AcceptInvitation', () => {
  it('shows a position the inviter assigned as fixed text, not a choice', async () => {
    renderPage();
    expect(await screen.findByTestId('assigned-position')).toBeInTheDocument();
    expect(screen.getByText(/cannot be changed here/i)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('older invitations with no assigned position still let the person choose', async () => {
    position = null;
    renderPage();
    expect(await screen.findByLabelText(/your position/i)).toBeInTheDocument();
    expect(screen.queryByTestId('assigned-position')).toBeNull();
  });
});
