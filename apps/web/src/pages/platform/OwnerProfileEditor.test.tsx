import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { emptyOwnerProfile, type OwnerProfileAdminView } from '@engineeringos/types';

const api = vi.hoisted(() => ({
  getOwnerProfile: vi.fn(), saveOwnerProfile: vi.fn(), publishOwnerProfile: vi.fn(), unpublishOwnerProfile: vi.fn(),
  removeOwnerProfileFile: vi.fn(), ownerProfileFileUrl: vi.fn(), ownerProfileAudit: vi.fn(), uploadOwnerProfileFile: vi.fn(),
}));
vi.mock('../../lib/api/owner-profile.api', () => api);
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'Not found.' }));

import OwnerProfileEditor from './OwnerProfileEditor';

const view = (o: Partial<OwnerProfileAdminView> = {}): OwnerProfileAdminView => ({
  draft: emptyOwnerProfile(), hasPhoto: false, hasCv: false, cvSizeBytes: null, published: false, publishedAt: null, updatedAt: null,
  unpublishedChanges: false, publicRouteOn: false, storageReady: true,
  identity: { platform: 'M4OS', accessLevel: 'Platform Owner', companyRole: 'super_admin', allProjects: true, assignedBy: 'server_configuration' }, ...o,
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><OwnerProfileEditor /></QueryClientProvider>);
}

describe('OwnerProfileEditor (Platform Owner only)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getOwnerProfile.mockResolvedValue(view());
    api.ownerProfileAudit.mockResolvedValue([]);
    api.saveOwnerProfile.mockImplementation(async (c) => view({ draft: c }));
    api.publishOwnerProfile.mockResolvedValue(view({ published: true, publishedAt: '2026-12-27T00:00:00Z' }));
    api.unpublishOwnerProfile.mockResolvedValue(view());
  });

  it('shows the verified identity and how it is assigned', async () => {
    renderIt();
    const id = await screen.findByRole('region', { name: 'Platform Owner identity' });
    expect(within(id).getByText('Platform Owner (Super Admin)')).toBeInTheDocument();
    expect(within(id).getByText(/cannot be self-assigned/)).toBeInTheDocument();
  });

  it('saves a draft, then publishes it; publish waits for the save', async () => {
    renderIt();
    const headline = await screen.findByLabelText(/^Professional headline/);
    await userEvent.type(headline, 'My headline');
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(api.saveOwnerProfile).toHaveBeenCalledWith(expect.objectContaining({ headline: 'My headline' }));
    expect(await screen.findByText(/Draft saved/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(api.publishOwnerProfile).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Unpublish' })).toBeInTheDocument();
  });

  it('adds, reorders and removes roles', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a role' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a role' }));
    const roles = screen.getAllByRole('group', { name: /Role \d/ });
    await userEvent.type(within(roles[0]).getByLabelText('Employer'), 'First');
    await userEvent.type(within(roles[1]).getByLabelText('Employer'), 'Second');
    await userEvent.click(screen.getByRole('button', { name: 'Move role 2 up' }));
    expect(within(screen.getAllByRole('group', { name: /Role \d/ })[0]).getByLabelText('Employer')).toHaveValue('Second');
    await userEvent.click(screen.getByRole('button', { name: 'Remove role 1' }));
    expect(screen.getAllByRole('group', { name: /Role \d/ })).toHaveLength(1);
  });

  it('previews the page with clearly marked placeholders', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Preview' }));
    expect(screen.getByText(/Placeholder: professional headline/)).toBeInTheDocument();
  });

  it('while migration 141 is held, the editor and preview work but nothing can be saved', async () => {
    api.getOwnerProfile.mockResolvedValue(view({ storageReady: false }));
    renderIt();
    expect(await screen.findByText(/Migration 141 is held/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Professional headline/), 'Draft only');
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('Draft only')).toBeInTheDocument();
  });

  it('shows the server answer to anyone who is not the owner', async () => {
    api.getOwnerProfile.mockRejectedValue(new Error('404'));
    renderIt();
    expect(await screen.findByText('Not found.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Professional headline/)).toBeNull();
  });
});
