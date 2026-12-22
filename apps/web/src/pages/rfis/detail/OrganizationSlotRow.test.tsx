import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OrganizationSlotRow } from './OrganizationSlotRow';
import * as projectsApi from '../../../lib/api/projects.api';

vi.mock('../../../lib/api/projects.api', () => ({
  getOrganizations: vi.fn(),
  uploadOrganizationLogo: vi.fn(),
}));

function renderRow(canEdit: boolean) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <OrganizationSlotRow projectId="p1" canEdit={canEdit} />
    </QueryClientProvider>,
  );
}

// jsdom has no matchMedia, so MobileFold renders its phone layout: a fold button to open.
async function openFold() {
  fireEvent.click(await screen.findByRole('button', { name: /project organizations/i }));
}

describe('OrganizationSlotRow', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing for a reader when no organization is configured', async () => {
    vi.mocked(projectsApi.getOrganizations).mockResolvedValue([]);
    const { container } = renderRow(false);
    await waitFor(() => expect(projectsApi.getOrganizations).toHaveBeenCalledWith('p1'));
    expect(container.textContent).toBe('');
  });

  it('shows an editor the empty strip with an upload control per slot', async () => {
    vi.mocked(projectsApi.getOrganizations).mockResolvedValue([]);
    renderRow(true);
    expect(await screen.findByText('No logos added yet')).toBeInTheDocument();
    await openFold();
    expect(screen.getAllByText('No logo')).toHaveLength(6);
    expect(screen.getAllByText('Upload logo')).toHaveLength(6);
    expect(screen.getByText('Lead Design Consultant')).toBeInTheDocument();
  });

  it('shows the configured logo and name to a reader without edit controls', async () => {
    vi.mocked(projectsApi.getOrganizations).mockResolvedValue([
      { slot: 'client', name: 'Acme Developments', logoUrl: 'https://x/logo.png' },
    ] as never);
    renderRow(false);
    await openFold();
    const img = await screen.findByRole('img', { name: 'Acme Developments' });
    expect(img).toHaveAttribute('src', 'https://x/logo.png');
    expect(screen.getAllByText('No logo')).toHaveLength(5);
    expect(screen.queryByText(/upload logo|change logo/i)).toBeNull();
    expect(screen.queryByText('No logos added yet')).toBeNull();
  });

  it('uploads the chosen file for the right slot and offers "Change logo" where one exists', async () => {
    vi.mocked(projectsApi.getOrganizations).mockResolvedValue([
      { slot: 'pmc', name: null, logoUrl: 'https://x/pmc.png' },
    ] as never);
    vi.mocked(projectsApi.uploadOrganizationLogo).mockResolvedValue({} as never);
    const { container } = renderRow(true);
    await openFold();
    expect(await screen.findByText('Change logo')).toBeInTheDocument();
    // no name → alt falls back to the slot label
    expect(screen.getByRole('img', { name: 'PMC' })).toBeInTheDocument();
    const inputs = container.querySelectorAll('input[type="file"]');
    const file = new File(['x'], 'logo.png', { type: 'image/png' });
    fireEvent.change(inputs[0], { target: { files: [file] } });
    await waitFor(() => expect(projectsApi.uploadOrganizationLogo).toHaveBeenCalledWith('p1', 'client', file));
  });

  it('shows the API error when the upload fails', async () => {
    vi.mocked(projectsApi.getOrganizations).mockResolvedValue([]);
    vi.mocked(projectsApi.uploadOrganizationLogo).mockRejectedValue(new Error('Logo too large'));
    const { container } = renderRow(true);
    await openFold();
    const file = new File(['x'], 'logo.png', { type: 'image/png' });
    fireEvent.change(container.querySelectorAll('input[type="file"]')[2], { target: { files: [file] } });
    expect(await screen.findByText(/Logo too large/)).toBeInTheDocument();
    expect(projectsApi.uploadOrganizationLogo).toHaveBeenCalledWith('p1', 'ldc', file);
  });
});
