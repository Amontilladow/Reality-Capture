import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { emptyOwnerProfile, type OwnerProfileAdminView } from '@engineeringos/types';
import { readStartingDraft } from '../../components/personal-site/personal-site-data';

const api = vi.hoisted(() => ({ getOwnerProfile: vi.fn(), saveOwnerProfile: vi.fn() }));
vi.mock('../../lib/api/owner-profile.api', () => api);
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'Not found.' }));

import PersonalSitePreview from './PersonalSitePreview';

const view = (o: Partial<OwnerProfileAdminView> = {}): OwnerProfileAdminView => ({
  draft: emptyOwnerProfile(), hasPhoto: false, hasCv: false, cvSizeBytes: null, published: false, publishedAt: null, updatedAt: null,
  unpublishedChanges: false, publicRouteOn: false, storageReady: false,
  identity: { platform: 'M4OS', accessLevel: 'Platform Owner', companyRole: 'super_admin', allProjects: true, assignedBy: 'server_configuration' }, ...o,
});

const draftFile = (o: object) => new File([JSON.stringify(o)], 'starting-draft.json', { type: 'application/json' });
const sample = {
  ...emptyOwnerProfile(), displayName: 'File Name', headline: 'From the file',
  personalSite: { portfolio: [{ id: 'k', title: 'Held project', kind: 'Project', authorised: false }] },
};

const renderIt = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PersonalSitePreview /></QueryClientProvider>);

describe('Personal website preview (Future updates, owner only)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getOwnerProfile.mockResolvedValue(view());
  });

  it('shows placeholders from the empty draft, then the loaded file, without saving while migration 141 is held', async () => {
    renderIt();
    expect(await screen.findByText(/Your saved draft is empty/)).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText('Load starting draft file'), draftFile(sample));
    expect(await screen.findByRole('heading', { level: 1, name: 'File Name' })).toBeInTheDocument();
    expect(screen.getByText(/read in this browser only/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save as draft' })).toBeNull();
    await userEvent.click(screen.getAllByRole('button', { name: 'Portfolio' })[0]);
    expect(screen.getByText('Held project')).toBeInTheDocument();
    expect(screen.getByText('Hidden on the public site')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Mobile' }));
    expect(screen.getByTestId('personal-site-frame').className).toContain('max-w-[390px]');
    expect(api.saveOwnerProfile).not.toHaveBeenCalled();
  });

  it('saves the loaded file only when the owner presses Save as draft and storage is ready', async () => {
    api.getOwnerProfile.mockResolvedValue(view({ storageReady: true }));
    api.saveOwnerProfile.mockResolvedValue(view({ storageReady: true }));
    renderIt();
    await userEvent.upload(await screen.findByLabelText('Load starting draft file'), draftFile(sample));
    await userEvent.click(await screen.findByRole('button', { name: 'Save as draft' }));
    expect(api.saveOwnerProfile).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'File Name' }));
  });

  it('shows an error, not the site, when the owner profile cannot be read', async () => {
    api.getOwnerProfile.mockRejectedValue(new Error('404'));
    renderIt();
    expect(await screen.findByText('Not found.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});

describe('readStartingDraft', () => {
  it('normalises the file, dropping unknown keys and non-https links', async () => {
    const c = await readStartingDraft(draftFile({ displayName: 'X', productUrl: 'javascript:alert(1)', secret: 'leak' }));
    expect(c.displayName).toBe('X');
    expect(c.productUrl).toBe('');
    expect(JSON.stringify(c)).not.toContain('leak');
  });

  it('refuses a file that is not a JSON object or is too large', async () => {
    await expect(readStartingDraft(new Blob(['not json']))).rejects.toThrow(/not a valid starting draft/);
    await expect(readStartingDraft(new Blob(['[1,2]']))).rejects.toThrow(/not a valid starting draft/);
    await expect(readStartingDraft(new Blob(['x'.repeat(300 * 1024)]))).rejects.toThrow(/too large/);
  });
});
