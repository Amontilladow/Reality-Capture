import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import BimModelsPage from './BimModelsPage';
import * as bim from '../../lib/api/bim.api';
import { alertDialog, confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/bim.api', () => ({ listBimModels: vi.fn(), reprocessModel: vi.fn(), deleteBimModel: vi.fn(), bulkDeleteBimModels: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn(), alertDialog: vi.fn() }));
vi.mock('../../components/bim-viewer/BimModelUploadModal', () => ({ BimModelUploadModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Upload IFC</div> : null) }));

const models = [
  { id: 'm1', name: 'YBV-ARC.ifc', status: 'ready', elementCount: 1234 },
  { id: 'm2', name: 'YBV-MEP.ifc', status: 'processing', processingProgress: 45, processingStage: 'Extracting elements' },
  { id: 'm3', name: 'YBV-STR.ifc', status: 'failed', processingError: 'Unsupported IFC schema' },
];

function item(name: string) {
  return screen.getByText(name).closest('li') as HTMLElement;
}

function renderPage() {
  return renderWithProviders(<BimModelsPage />, { route: '/projects/p1/bim', path: '/projects/:projectId/bim' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(bim.listBimModels).mockResolvedValue(models as never);
});

describe('BimModelsPage', () => {
  it('shows the empty state', async () => {
    vi.mocked(bim.listBimModels).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No BIM models yet. Upload an IFC file to get started.')).toBeInTheDocument();
  });

  it('shows each model status with the right details and actions', async () => {
    renderPage();
    await screen.findByText('YBV-ARC.ifc');
    expect(within(item('YBV-ARC.ifc')).getByText('1234 elements')).toBeInTheDocument();
    expect(within(item('YBV-ARC.ifc')).getByRole('link', { name: 'Open viewer' })).toHaveAttribute('href', '/projects/p1/bim/m1');
    expect(within(item('YBV-MEP.ifc')).getByText('Extracting elements · 45%')).toBeInTheDocument();
    expect(within(item('YBV-STR.ifc')).getByText('Unsupported IFC schema')).toBeInTheDocument();
    expect(within(item('YBV-STR.ifc')).getByText('Failed')).toBeInTheDocument();
  });

  it('retries a failed model and alerts when that fails', async () => {
    vi.mocked(bim.reprocessModel).mockResolvedValueOnce({} as never).mockRejectedValueOnce(new Error('Worker offline'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('YBV-STR.ifc');
    await user.click(within(item('YBV-STR.ifc')).getByRole('button', { name: 'Retry' }));
    expect(bim.reprocessModel).toHaveBeenCalledWith('p1', 'm3');
    await user.click(within(item('YBV-STR.ifc')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(alertDialog).toHaveBeenCalledWith('Worker offline', "Couldn't reprocess the model"));
  });

  it('deletes one model after confirmation and shows errors', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(bim.deleteBimModel).mockRejectedValue(new Error('Model is linked to issues'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('YBV-ARC.ifc');
    await user.click(within(item('YBV-ARC.ifc')).getByRole('button', { name: 'Delete' }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete "YBV-ARC.ifc" and every element extracted from it? This cannot be undone.');
    await waitFor(() => expect(bim.deleteBimModel).toHaveBeenCalledWith('p1', 'm1'));
    expect(await screen.findByText('Model is linked to issues')).toBeInTheDocument();
  });

  it('selects all and bulk-deletes', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(bim.bulkDeleteBimModels).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('YBV-ARC.ifc');
    await user.click(screen.getByLabelText('Select all'));
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    await waitFor(() => expect(bim.bulkDeleteBimModels).toHaveBeenCalledWith('p1', ['m1', 'm2', 'm3']));
    await waitFor(() => expect(screen.queryByText('3 selected')).not.toBeInTheDocument());
  });

  it('opens the upload modal', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Upload IFC model' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Upload IFC');
  });

  it('shows why an imported model cannot be viewed, and disables the viewer', async () => {
    const reason = 'The 3D view could not be built from the model geometry. Elements and properties were imported, but this model cannot be opened in the viewer.';
    vi.mocked(bim.listBimModels).mockResolvedValue([
      { id: 'm4', name: 'NoView.ifc', status: 'ready', viewable: false, elementCount: 7, warnings: [reason] },
      { id: 'm5', name: 'Partial.ifc', status: 'ready', viewable: true, elementCount: 7, elementsSkipped: 2, warnings: ['Not imported: IFCWALL.'] },
    ] as never);
    renderPage();
    await screen.findByText('NoView.ifc');
    const blocked = within(item('NoView.ifc'));
    expect(blocked.getByRole('alert')).toHaveTextContent('cannot be opened in the viewer');
    expect(blocked.getAllByText(/could not be built from the model geometry/)).toHaveLength(1);
    expect(blocked.getByRole('alert')).toHaveTextContent('could not be built from the model geometry');
    expect(blocked.getByText('Not viewable')).toBeInTheDocument();
    expect(blocked.queryByText('Ready')).not.toBeInTheDocument();
    expect(blocked.getByRole('button', { name: 'Open viewer' })).toBeDisabled();
    expect(blocked.queryByRole('link', { name: 'Open viewer' })).not.toBeInTheDocument();
    const partial = within(item('Partial.ifc'));
    expect(partial.getByText('Partially imported: 2 elements missing')).toBeInTheDocument();
    expect(partial.getByRole('link', { name: 'Open viewer' })).toBeInTheDocument();
    expect(partial.queryByRole('alert')).not.toBeInTheDocument();
  });
});
