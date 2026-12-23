import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const requestToJoinProject = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/projects.api', () => ({ requestToJoinProject }));
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: (e: Error) => e.message }));

import JoinProjectPage from './JoinProjectPage';

function renderAt(url: string) {
  return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><JoinProjectPage /></MemoryRouter></QueryClientProvider>);
}

describe('JoinProjectPage', () => {
  beforeEach(() => { requestToJoinProject.mockReset(); });

  it('files one request with the link’s code and says the administrator will confirm', async () => {
    requestToJoinProject.mockResolvedValue({ status: 'pending', projectId: 'p1', projectName: 'Dive' });
    renderAt('/join-project?code=DIVE2345');
    expect(await screen.findByText(/request to join “Dive” was sent/)).toBeInTheDocument();
    expect(requestToJoinProject).toHaveBeenCalledTimes(1);
    expect(requestToJoinProject).toHaveBeenCalledWith('DIVE2345');
  });

  it('tells an existing member and offers the project', async () => {
    requestToJoinProject.mockResolvedValue({ status: 'member', projectId: 'p1', projectName: 'Dive' });
    renderAt('/join-project?code=DIVE2345');
    expect(await screen.findByText(/already a member of “Dive”/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the project' })).toBeInTheDocument();
  });

  it('shows the refusal for a link that is not valid for this account', async () => {
    requestToJoinProject.mockImplementation(async () => { throw new Error('This link is not valid for your account.'); });
    renderAt('/join-project?code=OTHER123');
    expect(await screen.findByText('This link is not valid for your account.')).toBeInTheDocument();
  });

  it('does nothing without a code', () => {
    renderAt('/join-project');
    expect(screen.getByText(/link is incomplete/)).toBeInTheDocument();
    expect(requestToJoinProject).not.toHaveBeenCalled();
  });
});
