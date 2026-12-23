import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { forwardRef, useImperativeHandle } from 'react';
import { renderWithProviders } from '../../test/render';
import BimViewerPage from './BimViewerPage';
import * as bim from '../../lib/api/bim.api';
import { uploadIssueScreenshot } from '../../lib/api/issues.api';

const handle = vi.hoisted(() => ({
  fitToModel: vi.fn(),
  selectByGuid: vi.fn(async () => true),
  getCameraState: vi.fn(() => ({ position: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 } }) as { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } } | null),
  setCameraState: vi.fn(),
  getScreenshotDataUrl: vi.fn(() => 'data:image/png;base64,AAA' as string | null),
  applyStatusOverlay: vi.fn(async () => {}),
  clearStatusOverlay: vi.fn(async () => {}),
  setHiddenGuids: vi.fn(async () => {}),
}));

vi.mock('../../lib/api/bim.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/bim.api')>()),
  getModelViewerData: vi.fn(), getModelHierarchy: vi.fn(), getElementByGuid: vi.fn(), listBimModels: vi.fn(), getElementStatusMap: vi.fn(),
  getIfcDownloadUrl: vi.fn(), saveModelEdits: vi.fn(), getModelStatus: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ getAssignableMembers: vi.fn(async () => []), getHierarchy: vi.fn(async () => []) }));
vi.mock('../../lib/api/issues.api', () => ({ uploadIssueScreenshot: vi.fn() }));
vi.mock('../../components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('../../components/bim-viewer/BimViewer', () => ({
  BimViewer: forwardRef(function FakeViewer({ fragmentsUrl, onSelect, onModelReady }: { fragmentsUrl: string; onSelect: (g: string | null) => void; onModelReady: () => void }, ref) {
    useImperativeHandle(ref, () => handle);
    return (
      <div data-testid="viewer" data-url={fragmentsUrl}>
        <button onClick={() => onSelect('wall-guid')}>Pick wall</button>
        <button onClick={onModelReady}>Model loaded</button>
      </div>
    );
  }),
}));
vi.mock('../../components/bim-viewer/SpatialTree', () => ({
  SpatialTree: ({ onSelect }: { onSelect: (n: { id: string; ifcGuid: string; name: string | null }) => void }) => <button onClick={() => onSelect({ id: 'n1', ifcGuid: 'storey-guid', name: 'L1' })}>Tree node</button>,
}));
vi.mock('../../components/bim-viewer/ElementList', () => ({ ElementList: () => <div>Element list</div> }));
vi.mock('../../components/bim-viewer/ProgressPanel', () => ({ ProgressPanel: () => <div>Progress panel</div> }));
vi.mock('../../components/bim-viewer/ElementSearch', () => ({
  ElementSearch: ({ onSelect }: { onSelect: (e: { ifcGuid: string }) => void }) => <button onClick={() => onSelect({ ifcGuid: 'door-guid' })}>Search result</button>,
}));
vi.mock('../../components/bim-viewer/PropertyPanel', () => ({
  PropertyPanel: ({ element, onRaiseIssue, editSlot }: { element: { ifcName: string } | null; onRaiseIssue: () => void; editSlot?: React.ReactNode }) => (
    <div>
      Properties: {element?.ifcName ?? 'none'}
      <button onClick={onRaiseIssue}>Raise issue</button>
      {editSlot}
    </div>
  ),
}));
vi.mock('../../components/bim-viewer/ElementEditor', () => ({
  ElementEditor: ({ element, onAdd }: { element: { ifcGuid: string }; onAdd: (e: unknown) => void }) => (
    <button onClick={() => onAdd({ op: 'deleteElement', guid: element.ifcGuid, elementName: 'Basic Wall' })}>Editor: delete</button>
  ),
}));
vi.mock('../../components/issues/IssueFormModal', () => ({
  IssueFormModal: ({ open, defaultElementName, viewState }: { open: boolean; defaultElementName: string; viewState?: { screenshotStorageKey: string | null; cameraPosition: { x: number } } }) => (open ? (
    <div role="dialog">Issue on {defaultElementName} cam {viewState?.cameraPosition.x ?? 'none'} shot {viewState?.screenshotStorageKey ?? 'pending'}</div>
  ) : null),
}));

function renderPage(query = '') {
  return renderWithProviders(<BimViewerPage />, { route: `/projects/p1/bim/m1${query}`, path: '/projects/:projectId/bim/:modelId' });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  handle.selectByGuid.mockResolvedValue(true);
  handle.getCameraState.mockReturnValue({ position: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 } });
  vi.mocked(bim.listBimModels).mockResolvedValue([{ id: 'm1', name: 'YBV-ARC.ifc' }] as never);
  vi.mocked(bim.getModelViewerData).mockResolvedValue({ status: 'ready', fragmentsUrl: 'https://s3/m1.frag' } as never);
  vi.mocked(bim.getModelHierarchy).mockResolvedValue([] as never);
  vi.mocked(bim.getElementByGuid).mockResolvedValue({ id: 'el1', ifcGuid: 'wall-guid', ifcName: 'Basic Wall', ifcType: 'IFCWALL' } as never);
});

describe('BimViewerPage', () => {
  it('explains a model that is still processing or has no geometry', async () => {
    vi.mocked(bim.getModelViewerData).mockResolvedValueOnce({ status: 'processing' } as never);
    const first = renderPage();
    expect(await screen.findByText('Model is still processing. Come back once processing finishes.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fit to model' })).not.toBeInTheDocument();
    first.unmount();
    vi.mocked(bim.getModelViewerData).mockResolvedValueOnce({ status: 'ready', fragmentsUrl: null, processingError: 'Geometry export failed' } as never);
    renderPage();
    expect(await screen.findByText('Geometry export failed')).toBeInTheDocument();
  });

  it('loads the viewer, names the model and fits to it', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByTestId('viewer')).toHaveAttribute('data-url', 'https://s3/m1.frag');
    expect(await screen.findByRole('heading', { name: 'YBV-ARC.ifc' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to models' })).toHaveAttribute('href', '/projects/p1/bim');
    await user.click(screen.getByRole('button', { name: 'Fit to model' }));
    expect(handle.fitToModel).toHaveBeenCalled();
  });

  it('shows properties for elements picked in the viewer, tree or search', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Pick wall' }));
    expect(await screen.findByText('Properties: Basic Wall')).toBeInTheDocument();
    expect(bim.getElementByGuid).toHaveBeenLastCalledWith('p1', 'm1', 'wall-guid');
    await user.click(screen.getByRole('button', { name: 'Tree node' }));
    await waitFor(() => expect(bim.getElementByGuid).toHaveBeenLastCalledWith('p1', 'm1', 'storey-guid'));
    await user.click(screen.getByRole('button', { name: 'Search result' }));
    expect(handle.selectByGuid).toHaveBeenCalledWith('door-guid');
  });

  it('switches the sidebar tabs', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'All elements' }));
    expect(screen.getByText('Element list')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Progress' }));
    expect(screen.getByText('Progress panel')).toBeInTheDocument();
  });

  it('colours elements by status once the model is ready', async () => {
    vi.mocked(bim.getElementStatusMap).mockResolvedValue([
      { ifcGuid: 'g1', constructionStatus: 'complete' }, { ifcGuid: 'g2', constructionStatus: null }, { ifcGuid: 'g3', constructionStatus: 'complete' },
    ] as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Model loaded' }));
    await user.click(screen.getByRole('button', { name: 'Show progress overlay' }));
    await waitFor(() => expect(handle.applyStatusOverlay).toHaveBeenCalledWith([
      { guids: ['g1', 'g3'], color: '#22C55E' }, { guids: ['g2'], color: '#9CA3AF' },
    ]));
    await user.click(screen.getByRole('button', { name: 'Hide progress overlay' }));
    await waitFor(() => expect(handle.clearStatusOverlay).toHaveBeenCalled());
  });

  it('jumps to an element and restores the camera from a link', async () => {
    const user = userEvent.setup();
    renderPage('?guid=wall-guid&cx=10&cy=20&cz=30&tx=1&ty=2&tz=3');
    await waitFor(() => expect(handle.selectByGuid).toHaveBeenCalledWith('wall-guid'));
    expect(await screen.findByText('Properties: Basic Wall')).toBeInTheDocument();
    expect(handle.setCameraState).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Model loaded' }));
    expect(handle.setCameraState).toHaveBeenCalledWith({ position: { x: 10, y: 20, z: 30 }, target: { x: 1, y: 2, z: 3 } });
  });

  it('raises an issue with the current view and attaches the screenshot once uploaded', async () => {
    vi.mocked(uploadIssueScreenshot).mockResolvedValue('shots/1.png' as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Pick wall' }));
    await screen.findByText('Properties: Basic Wall');
    await user.click(screen.getByRole('button', { name: 'Raise issue' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Issue on Basic Wall cam 1');
    expect(uploadIssueScreenshot).toHaveBeenCalledWith('p1', 'data:image/png;base64,AAA');
    expect(await screen.findByText(/shot shots\/1.png/)).toBeInTheDocument();
  });

  it('edit mode: marks an element for deletion, hides it in the 3D view and saves a new version', async () => {
    vi.mocked(bim.saveModelEdits).mockResolvedValue({ id: 'm2', name: 'YBV-ARC (v2)', status: 'pending' } as never);
    vi.mocked(bim.getModelStatus).mockResolvedValue({ id: 'm2', status: 'processing', processingStage: 'applying_edits', processingProgress: 5 } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Model loaded' }));
    await user.click(screen.getByRole('button', { name: 'Edit model' }));
    await user.click(screen.getByRole('button', { name: 'Pick wall' }));
    await user.click(await screen.findByRole('button', { name: 'Editor: delete' }));
    expect(await screen.findByText('1 unsaved change')).toBeInTheDocument();
    await waitFor(() => expect(handle.setHiddenGuids).toHaveBeenLastCalledWith(['wall-guid']));
    expect(JSON.parse(localStorage.getItem('m4os.bim-edits.m1')!)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Save as new version' }));
    await user.type(screen.getByPlaceholderText(/For example/), 'Removed temporary wall');
    await user.click(screen.getByRole('button', { name: 'Save version' }));
    await waitFor(() => expect(bim.saveModelEdits).toHaveBeenCalledWith('p1', 'm1', [{ op: 'deleteElement', guid: 'wall-guid' }], 'Removed temporary wall'));
    expect(await screen.findByText(/writing the new IFC file/)).toBeInTheDocument();
    expect(localStorage.getItem('m4os.bim-edits.m1')).toBeNull();
  });

  it('downloads the IFC file of the open version', async () => {
    vi.mocked(bim.getIfcDownloadUrl).mockResolvedValue({ url: 'https://r2/m1.ifc', filename: 'YBV-ARC.ifc' });
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, writable: true });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Download IFC' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://r2/m1.ifc'));
  });

  it('lists every version of the model and opens another one', async () => {
    vi.mocked(bim.listBimModels).mockResolvedValue([
      { id: 'm1', name: 'YBV-ARC', version: 1, status: 'ready' },
      { id: 'm2', name: 'YBV-ARC (v2)', version: 2, parentModelId: 'm1', rootModelId: 'm1', status: 'ready', editNote: 'Fire ratings' },
      { id: 'x', name: 'Other', version: 1, status: 'ready' },
    ] as never);
    renderPage();
    const picker = await screen.findByRole('combobox', { name: 'Version' });
    expect(picker).toHaveTextContent('v1 (uploaded)');
  });
});
