import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import CapturesPage from './CapturesPage';
import * as drawingsApi from '../../lib/api/drawings.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';
import type { Pin } from '../../lib/api/drawings.api';

vi.mock('../../lib/api/drawings.api', () => ({
  listDrawings: vi.fn(), getDrawing: vi.fn(), createPin: vi.fn(), getPins: vi.fn(), deleteDrawing: vi.fn(), bulkDeleteDrawings: vi.fn(), setCameraMap: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ getHierarchy: vi.fn(), updateLocation: vi.fn(), getProject: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/drawing/DrawingUploadModal', () => ({ DrawingUploadModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Upload plan</div> : null) }));
vi.mock('../../components/drawing/DrawingViewer', () => ({
  DrawingViewer: ({ fileUrl, isPdf, page, pins, placingMode, onPlacePin, onPinClick, onNumPages }: {
    fileUrl: string; isPdf: boolean; page: number; pins: Pin[]; placingMode: boolean;
    onPlacePin: (x: number, y: number) => void; onPinClick: (p: Pin) => void; onNumPages: (n: number) => void;
  }) => (
    <div data-testid="viewer" data-url={fileUrl} data-pdf={String(isPdf)} data-page={page} data-placing={String(placingMode)}>
      <button onClick={() => onPlacePin(0.25, 0.5)}>Click plan</button>
      <button onClick={() => onNumPages(2)}>Report 2 pages</button>
      {pins.map((p) => <button key={p.locationId} onClick={() => onPinClick(p)}>Pin {p.name}</button>)}
    </div>
  ),
}));
vi.mock('../../components/drawing/PinPanel', () => ({
  PinPanel: ({ pin, onMove }: { pin: Pin | null; onMove: (p: Pin) => void }) => (pin ? (
    <div role="complementary">
      Panel {pin.name}
      <button onClick={() => onMove(pin)}>Move pin</button>
    </div>
  ) : null),
}));

const drawings = [
  { id: 'd1', title: 'Ground floor plan', projectId: 'p1', storageKey: 'k', isCurrent: true, cameraMap: true },
  { id: 'd2', title: 'Roof plan', projectId: 'p1', storageKey: 'k2', isCurrent: true, cameraMap: true },
];
const pin = (over: Partial<Pin>): Pin => ({
  locationId: 'loc1', name: 'Lobby cam', posXNorm: 0.1, posYNorm: 0.1, pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '',
  captureCount: 0, linkedRecord: null, purpose: 'camera_location', ...over,
}) as Pin;

function renderPage(route = '/projects/p1/captures?view=map') {
  return renderWithProviders(<CapturesPage />, { route, path: '/projects/:projectId/captures' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(projectsApi.getHierarchy).mockResolvedValue([]);
  vi.mocked(drawingsApi.listDrawings).mockResolvedValue(drawings as never);
  vi.mocked(drawingsApi.getDrawing).mockImplementation(async (_p, id) => ({ ...drawings.find((d) => d.id === id), downloadUrl: `https://s3/${id}.PDF?sig` }) as never);
  vi.mocked(drawingsApi.getPins).mockResolvedValue([pin({}), pin({ locationId: 'loc2', name: 'Issue pin', purpose: 'issue' } as Partial<Pin>), pin({ locationId: 'loc3', name: 'Page two cam', pageNumber: 2 })]);
  vi.mocked(drawingsApi.createPin).mockResolvedValue(pin({ locationId: 'new', name: 'New cam' }));
});

describe('CapturesPage', () => {
  it('shows the empty state with no floor plans', async () => {
    vi.mocked(drawingsApi.listDrawings).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No floor plans on the camera map yet.')).toBeInTheDocument();
    expect(screen.getByText(/Upload a floor plan PDF/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument();
  });

  it('opens the first plan and shows only camera pins on the current page', async () => {
    renderPage();
    const viewer = await screen.findByTestId('viewer');
    expect(viewer).toHaveAttribute('data-url', 'https://s3/d1.PDF?sig');
    expect(viewer).toHaveAttribute('data-pdf', 'true');
    expect(await screen.findByRole('button', { name: 'Pin Lobby cam' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pin Issue pin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pin Page two cam' })).not.toBeInTheDocument();
    expect(screen.getByText('1 pin')).toBeInTheDocument();
  });

  it('pages through a multi-page plan', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Report 2 pages' }));
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(await screen.findByText('1 pin on this page (2 total)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('viewer')).toHaveAttribute('data-page', '2');
    expect(screen.getByRole('button', { name: 'Pin Page two cam' })).toBeInTheDocument();
  });

  it('drops a camera pin and opens its panel', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('viewer');
    await user.click(screen.getByRole('button', { name: 'Assign camera location' }));
    expect(screen.getByTestId('viewer')).toHaveAttribute('data-placing', 'true');
    await user.click(screen.getByRole('button', { name: 'Click plan' }));
    await waitFor(() => expect(drawingsApi.createPin).toHaveBeenCalledWith('p1', 'd1', { posXNorm: 0.25, posYNorm: 0.5, pageNumber: 1, purpose: 'camera_location' }));
    expect(await screen.findByText('Panel New cam')).toBeInTheDocument();
    expect(screen.getByTestId('viewer')).toHaveAttribute('data-placing', 'false');
  });

  it('moves an existing pin', async () => {
    vi.mocked(projectsApi.updateLocation).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Pin Lobby cam' }));
    await user.click(screen.getByRole('button', { name: 'Move pin' }));
    expect(screen.getByText('Click the drawing to move "Lobby cam"')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Click plan' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc1', { posXNorm: 0.25, posYNorm: 0.5 }));
    expect(drawingsApi.createPin).not.toHaveBeenCalled();
  });

  it('switches plans and opens a pin from a deep link', async () => {
    const user = userEvent.setup();
    renderPage('/projects/p1/captures?drawingId=d2&pinId=loc1');
    expect(await screen.findByText('Panel Lobby cam')).toBeInTheDocument();
    expect(drawingsApi.getDrawing).toHaveBeenCalledWith('p1', 'd2');
    await user.click(screen.getByRole('button', { name: 'Ground floor plan' }));
    await waitFor(() => expect(screen.getByTestId('viewer')).toHaveAttribute('data-url', 'https://s3/d1.PDF?sig'));
  });

  it('filters plans by title', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Roof plan' });
    await user.type(screen.getByLabelText('Search'), 'roof');
    expect(screen.queryByRole('button', { name: 'Ground floor plan' })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Search'));
    await user.type(screen.getByLabelText('Search'), 'zzz');
    expect(screen.getByText('No floor plans match these filters.')).toBeInTheDocument();
  });

  it('deletes one plan after confirmation and reports failures', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(drawingsApi.deleteDrawing).mockRejectedValue(new Error('Plan has captures'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Roof plan' });
    await user.click(screen.getAllByTitle('Delete drawing')[1]);
    expect(confirmDialog).toHaveBeenCalledWith('Delete "Roof plan" and every camera pin on it that holds nothing? Pins with photos or issues are kept. This cannot be undone.');
    await waitFor(() => expect(drawingsApi.deleteDrawing).toHaveBeenCalledWith('p1', 'd2'));
    expect(await screen.findByText('Plan has captures')).toBeInTheDocument();
  });

  it('bulk-deletes selected plans', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(drawingsApi.bulkDeleteDrawings).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Roof plan' });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Ground floor plan' }));
    await user.click(screen.getByRole('button', { name: 'Roof plan' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    await waitFor(() => expect(drawingsApi.bulkDeleteDrawings).toHaveBeenCalledWith('p1', ['d1', 'd2']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument());
  });

  it('opens the upload modal', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Upload/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Upload plan');
  });

  it('keeps a plan that was never added off the camera map until the user adds it', async () => {
    vi.mocked(drawingsApi.listDrawings).mockResolvedValue([{ ...drawings[0], id: 'issue-plan', title: 'Plan uploaded for an issue', cameraMap: false }] as never);
    vi.mocked(drawingsApi.setCameraMap).mockResolvedValue({} as never);
    renderPage();
    expect(await screen.findByText('No floor plans on the camera map yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('viewer')).not.toBeInTheDocument();
    expect(screen.getByText('1 project floor plan is not on the camera map yet.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Add existing floor plan'));
    await user.click(await screen.findByRole('option', { name: 'Plan uploaded for an issue' }));
    await waitFor(() => expect(drawingsApi.setCameraMap).toHaveBeenCalledWith('p1', 'issue-plan', true));
  });
});
