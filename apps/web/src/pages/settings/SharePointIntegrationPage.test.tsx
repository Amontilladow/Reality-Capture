import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import SharePointIntegrationPage from './SharePointIntegrationPage';
import * as sp from '../../lib/api/sharepoint-integration.api';
import { triggerSiteDrawingSync } from '../../lib/api/site-drawings.api';
import { listProjects } from '../../lib/api/projects.api';

vi.mock('../../lib/api/sharepoint-integration.api', () => ({
  getSharePointStatus: vi.fn(), connectSharePoint: vi.fn(), disconnectSharePoint: vi.fn(), mapSharePointProjectSite: vi.fn(), unmapSharePointProjectSite: vi.fn(),
}));
vi.mock('../../lib/api/site-drawings.api', () => ({ triggerSiteDrawingSync: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ listProjects: vi.fn() }));

const fieldInput = (label: string) => screen.getByText(label).nextElementSibling as HTMLInputElement;

async function pickProject(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('combobox', { name: 'Project' }));
  await user.click(await screen.findByRole('option', { name }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listProjects).mockResolvedValue({ data: [{ id: 'p1', name: 'YBV' }, { id: 'p2', name: 'DIRS' }] } as never);
  vi.mocked(sp.getSharePointStatus).mockResolvedValue({
    connected: true, isActive: true, tenantId: 'm4.onmicrosoft.com', lastSyncError: 'Drive not found',
    projectSites: { p1: { siteId: 'site-1', driveId: 'drive-1', folderPath: '/IFC' } },
  });
});

describe('SharePointIntegrationPage', () => {
  it('shows a disconnected tenant and connects with a trimmed tenant id', async () => {
    vi.mocked(sp.getSharePointStatus).mockResolvedValue({ connected: false, isActive: false, projectSites: {} });
    vi.mocked(sp.connectSharePoint).mockRejectedValueOnce(new Error('Tenant not found'));
    const user = userEvent.setup();
    renderWithProviders(<SharePointIntegrationPage />);
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    await user.type(screen.getByLabelText('Tenant ID'), '  contoso.onmicrosoft.com ');
    await user.click(connect);
    await waitFor(() => expect(sp.connectSharePoint).toHaveBeenCalledWith('contoso.onmicrosoft.com'));
    expect(await screen.findByText('Tenant not found')).toBeInTheDocument();
  });

  it('shows a connected tenant with its sync issue and disconnects', async () => {
    vi.mocked(sp.disconnectSharePoint).mockResolvedValue({ disconnected: true });
    const user = userEvent.setup();
    renderWithProviders(<SharePointIntegrationPage />);
    expect(await screen.findByText('m4.onmicrosoft.com')).toBeInTheDocument();
    expect(screen.getByText('Sync issue')).toBeInTheDocument();
    expect(screen.getByText('Drive not found')).toBeInTheDocument();
    expect(screen.getAllByText('Never')).toHaveLength(2);
    expect(screen.getByLabelText('Reconnect with a different tenant ID')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(sp.disconnectSharePoint).toHaveBeenCalled());
  });

  it('loads an existing mapping, syncs and unmaps it', async () => {
    vi.mocked(triggerSiteDrawingSync).mockResolvedValue({ status: 'SUCCESS', drawingsSeen: 12, drawingsCreated: 3, revisionsCreated: 2, conflictsCreated: 1 } as never);
    vi.mocked(sp.unmapSharePointProjectSite).mockResolvedValue({ removed: true });
    const user = userEvent.setup();
    renderWithProviders(<SharePointIntegrationPage />);
    await screen.findByText('m4.onmicrosoft.com');
    await pickProject(user, 'YBV');
    expect(screen.getByText('drive-1')).toBeInTheDocument();
    expect(fieldInput('Site ID')).toHaveValue('site-1');
    expect(fieldInput('Folder path (optional)')).toHaveValue('/IFC');
    expect(screen.getByRole('button', { name: 'Update mapping' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/Sync completed: 12 seen, 3 new, 2 new revision\(s\), 1 needing review/)).toBeInTheDocument();
    expect(triggerSiteDrawingSync).toHaveBeenCalledWith('p1');
    await user.click(screen.getByRole('button', { name: 'Unmap' }));
    await waitFor(() => expect(sp.unmapSharePointProjectSite).toHaveBeenCalledWith('p1'));
  });

  it('saves a new mapping with only the filled fields', async () => {
    vi.mocked(sp.mapSharePointProjectSite).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithProviders(<SharePointIntegrationPage />);
    await screen.findByText('m4.onmicrosoft.com');
    await pickProject(user, 'DIRS');
    const save = screen.getByRole('button', { name: 'Save mapping' });
    expect(save).toBeDisabled();
    await user.type(fieldInput('Site ID'), 'site-9');
    await user.type(fieldInput('Drive ID'), 'drive-9');
    await user.type(fieldInput('Revision number column'), 'Rev');
    await user.click(save);
    await waitFor(() => expect(sp.mapSharePointProjectSite).toHaveBeenCalledWith('p2', { siteId: 'site-9', driveId: 'drive-9', revisionNumberField: 'Rev' }));
  });

  it('shows mapping errors from the API', async () => {
    vi.mocked(sp.mapSharePointProjectSite).mockRejectedValue(new Error('Drive unreachable'));
    const user = userEvent.setup();
    renderWithProviders(<SharePointIntegrationPage />);
    await screen.findByText('m4.onmicrosoft.com');
    await pickProject(user, 'YBV');
    await user.click(screen.getByRole('button', { name: 'Update mapping' }));
    expect(await screen.findByText('Drive unreachable')).toBeInTheDocument();
  });
});
