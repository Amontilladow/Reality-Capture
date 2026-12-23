import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import PrivateVaultPage from './PrivateVaultPage';
import * as vault from '../../lib/api/vault.api';
import { confirmDialog } from '../../store/confirm.store';
import { showToast } from '../../store/toast.store';

vi.mock('../../lib/api/vault.api', () => ({
  browseVault: vi.fn(), createVaultFolder: vi.fn(), deleteVaultFile: vi.fn(), deleteVaultFolder: vi.fn(), downloadVaultFile: vi.fn(),
  getVaultAudit: vi.fn(), getVaultFileUrl: vi.fn(), getVaultUsage: vi.fn(), listVaultFolders: vi.fn(), updateVaultFile: vi.fn(),
  updateVaultFolder: vi.fn(), uploadVaultFile: vi.fn(),
}));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../store/toast.store', () => ({ showToast: vi.fn() }));
vi.mock('../../components/file-viewer/FileViewerModal', () => ({
  FileViewerModal: ({ source }: { source: { filename: string } | null }) => (source ? <div data-testid="viewer">Viewing {source.filename}</div> : null),
}));

const root = {
  breadcrumbs: [],
  folders: [{ id: 'f1', name: 'Contracts', createdAt: '2026-01-01T00:00:00Z', fileCount: 2 }],
  files: [
    { id: 'x1', name: 'Lease', originalFilename: 'lease.pdf', mimeType: 'application/pdf', sizeBytes: 2048, notes: null, createdAt: '2026-01-02T00:00:00Z', updatedAt: '' },
    { id: 'x2', name: 'backup.bin', originalFilename: 'backup.bin', mimeType: 'application/octet-stream', sizeBytes: 10, notes: null, createdAt: '2026-01-02T00:00:00Z', updatedAt: '' },
  ],
};

function desktopTable() {
  return screen.getByRole('table');
}
function row(name: string) {
  return within(desktopTable()).getByText(name).closest('tr') as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(vault.getVaultUsage).mockResolvedValue({ files: 2, folders: 1, bytesUsed: 512 * 1024 * 1024, quotaBytes: 1024 * 1024 * 1024, quotaRemainingBytes: 512 * 1024 * 1024, maxFileBytes: 0, provider: 's3' });
  vi.mocked(vault.browseVault).mockImplementation(async (folderId?: string) => (folderId
    ? { breadcrumbs: [{ id: 'f1', name: 'Contracts' }], folders: [], files: [] }
    : root));
  vi.mocked(vault.createVaultFolder).mockResolvedValue({} as never);
  vi.mocked(vault.updateVaultFile).mockResolvedValue({} as never);
  vi.mocked(vault.deleteVaultFile).mockResolvedValue({ id: 'x1' });
  vi.mocked(vault.listVaultFolders).mockResolvedValue([{ id: 'f1', parentId: null, name: 'Contracts', path: '/Contracts' }]);
});

describe('PrivateVaultPage', () => {
  it('shows usage against the quota and the root listing', async () => {
    renderWithProviders(<PrivateVaultPage />);
    expect(await screen.findByText('512 MB used · 2 files · 1 folder')).toBeInTheDocument();
    await screen.findByRole('table');
    expect(screen.getByText('1.0 GB quota · 512 MB free')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
    expect(within(row('Lease')).getByText('lease.pdf')).toBeInTheDocument();
    expect(within(row('Lease')).getByRole('button', { name: 'View' })).toBeInTheDocument();
    expect(within(row('backup.bin')).queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
  });

  it('opens a folder, shows breadcrumbs and an empty state, and goes back to the root', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    await screen.findByRole('table');
    await user.click(within(desktopTable()).getByRole('button', { name: /Contracts/ }));
    expect(await screen.findByText('This folder is empty. Upload files or create a folder.')).toBeInTheDocument();
    expect(vault.browseVault).toHaveBeenLastCalledWith('f1');
    const nav = screen.getByRole('navigation', { name: 'Folder path' });
    expect(within(nav).getByRole('button', { name: 'Contracts' })).toBeInTheDocument();
    await user.click(within(nav).getByRole('button', { name: 'Vault' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(row('Lease')).toBeInTheDocument();
  });

  it('creates a folder through the name prompt and confirms with a toast', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    await user.click(screen.getByRole('button', { name: '+ Folder' }));
    await user.type(screen.getByLabelText('Folder name'), ' Invoices ');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(vault.createVaultFolder).toHaveBeenCalledWith('Invoices', undefined));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Folder "Invoices" created', 'success'));
  });

  it('views a supported file and downloads an unsupported one', async () => {
    vi.mocked(vault.downloadVaultFile).mockResolvedValue();
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    await screen.findByRole('table');
    await user.click(within(row('Lease')).getByRole('button', { name: 'View' }));
    expect(screen.getByTestId('viewer')).toHaveTextContent('Viewing lease.pdf');
    await user.click(within(row('backup.bin')).getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(vault.downloadVaultFile).toHaveBeenCalledWith('x2'));
  });

  it('renames, moves and deletes a file', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    await screen.findByRole('table');
    await user.click(within(row('Lease')).getByRole('button', { name: 'Rename' }));
    const input = screen.getByLabelText('File name');
    expect(input).toHaveValue('Lease');
    await user.clear(input);
    await user.type(input, 'Lease 2027');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(vault.updateVaultFile).toHaveBeenCalledWith('x1', { name: 'Lease 2027' }));

    await user.click(within(row('Lease')).getByRole('button', { name: 'Move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move "Lease"' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Destination folder' }));
    await user.click(await screen.findByRole('option', { name: '/Contracts' }));
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(vault.updateVaultFile).toHaveBeenLastCalledWith('x1', { folderId: 'f1' }));

    await user.click(within(row('Lease')).getByRole('button', { name: 'Delete' }));
    expect(confirmDialog).toHaveBeenCalledWith({ message: 'Delete "Lease"? The file is permanently removed from storage.', tone: 'danger' });
    await waitFor(() => expect(vault.deleteVaultFile).toHaveBeenCalledWith('x1'));
  });

  it('shows an error when deleting a non-empty folder fails', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(vault.deleteVaultFolder).mockRejectedValue(new Error('Folder is not empty'));
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    await screen.findByRole('table');
    const folderRow = within(desktopTable()).getByRole('button', { name: /Contracts/ }).closest('tr') as HTMLElement;
    await user.click(within(folderRow).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Folder is not empty');
  });

  it('uploads each chosen file into the current folder and reports per-file failures', async () => {
    vi.mocked(vault.uploadVaultFile).mockResolvedValueOnce({} as never).mockRejectedValueOnce(new Error('Too large'));
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    await screen.findByRole('table');
    const a = new File(['a'], 'a.pdf');
    const b = new File(['b'], 'b.iso');
    await user.upload(screen.getByLabelText('Choose files to upload'), [a, b]);
    await waitFor(() => expect(vault.uploadVaultFile).toHaveBeenCalledTimes(2));
    expect(vi.mocked(vault.uploadVaultFile).mock.calls[0].slice(0, 2)).toEqual([a, undefined]);
    expect(await screen.findByRole('alert')).toHaveTextContent('b.iso: Too large');
  });

  it('shows the activity log on demand', async () => {
    vi.mocked(vault.getVaultAudit).mockResolvedValue([{ id: 1, userEmail: null, action: 'vault.file_uploaded', resourceType: 'file', resourceLabel: 'lease.pdf', metadata: null, occurredAt: '2026-01-02T00:00:00Z' }]);
    const user = userEvent.setup();
    renderWithProviders(<PrivateVaultPage />);
    expect(vault.getVaultAudit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Show activity log' }));
    expect(await screen.findByText('file uploaded · lease.pdf')).toBeInTheDocument();
  });
});
