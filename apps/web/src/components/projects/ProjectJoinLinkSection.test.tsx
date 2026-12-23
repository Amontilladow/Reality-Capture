import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let state: { joinCode: string | null; available: boolean } = { joinCode: 'DIVE2345', available: true };
const regenerate = vi.fn(async () => { state = { joinCode: 'NEWCODE9', available: true }; return state; });
vi.mock('../../lib/api/projects.api', () => ({
  getProjectJoinCode: vi.fn(async () => state),
  regenerateProjectJoinCode: (...a: unknown[]) => regenerate(...(a as [])),
}));
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'error' }));

import { ProjectJoinLinkSection } from './ProjectJoinLinkSection';

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ProjectJoinLinkSection projectId="p-dive" projectName="Dive" /></QueryClientProvider>);
}

describe('ProjectJoinLinkSection', () => {
  beforeEach(() => { state = { joinCode: 'DIVE2345', available: true }; regenerate.mockClear(); });

  it('shows this project’s own link, not the company code', async () => {
    renderIt();
    const input = await screen.findByLabelText('Project join link');
    expect((input as HTMLInputElement).value).toContain('/join-project?code=DIVE2345');
    expect(screen.getByText(/Join link for “Dive”/)).toBeInTheDocument();
  });

  it('asks before replacing, and says only this project is affected', async () => {
    renderIt();
    await userEvent.click(await screen.findByText('Replace this project’s link'));
    expect(regenerate).not.toHaveBeenCalled();
    expect(screen.getByText(/Other projects are not affected/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('Yes, replace it'));
    await waitFor(() => expect(regenerate).toHaveBeenCalledTimes(1));
  });

  it('can be cancelled without replacing anything', async () => {
    renderIt();
    await userEvent.click(await screen.findByText('Replace this project’s link'));
    await userEvent.click(screen.getByText('Cancel'));
    expect(regenerate).not.toHaveBeenCalled();
  });

  it('says so plainly while the system update is pending', async () => {
    state = { joinCode: null, available: false };
    renderIt();
    expect(await screen.findByText(/available after the next system update/)).toBeInTheDocument();
    expect(screen.queryByText('Create join link')).not.toBeInTheDocument();
  });
});
