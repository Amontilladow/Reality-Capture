import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import FloorPlanViewer from './FloorPlanViewer';
import * as drawingsApi from '../../lib/api/drawings.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';
import type { Pin } from '../../lib/api/drawings.api';

vi.mock('../../lib/api/drawings.api', () => ({
  listDrawings: vi.fn(), getDrawing: vi.fn(), createPin: vi.fn(), getPins: vi.fn(), deleteDrawing: vi.fn(), bulkDeleteDrawings: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ getHierarchy: vi.fn(), updateLocation: vi.fn(), getMembers: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/drawing/DrawingUploadModal', () => ({ DrawingUploadModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Upload plan form</div> : null) }));
vi.mock('../../components/drawing/DrawingViewer', () => ({
  DrawingViewer: ({ fileUrl, isPdf, page, pins, placingMode, onPlacePin, onPinClick, onNumPages }: {
    fileUrl: string; isPdf: boolean; page: number; pins: Pin[]; placingMode: boolean;
    onPlacePin: (x: number, y: number) => void; onPinClick: (p: Pin) => void; onNumPages: (n: number) => void;
  }) => (
    <div data-testid="viewer" data-url={fileUrl} data-pdf={String(isPdf)} data-page={page} data-placing={String(placingMode)}>
      <button onClick={() => onPlacePin(0.4, 0.6)}>Click plan</button>
      <button onClick={() => onNumPages(3)}>Report 3 pages</button>
      {pins.map((p) => <button key={p.locationId} onClick={() => onPinClick(p)}>Pin {p.name}</button>)}
    </div>
  ),
}));
vi.mock('../../components/drawing/PinPanel', () => ({
  PinPanel: ({ pin, onMove, onClose }: { pin: Pin | null; onMove: (p: Pin) => void; onClose: () => void }) => (pin ? (
    <div role="complementary">
      Panel {pin.name}
      <button onClick={() => onMove(pin)}>Move pin</button>
      <button onClick={onClose}>Close panel</button>
    </div>
  ) : null),
}));

const hierarchy = [{ id: 'b1', name: 'Villa A', levels: [{ id: 'l1', name: 'Ground', levelOrder: 1 }] }];
const drawings = [
  { id: 'd1', title: 'GF architectural', projectId: 'p1', storageKey: 'k', isCurrent: true, levelId: 'l1', drawingType: 'Architectural' },
  { id: 'd2', title: 'GF MEP', projectId: 'p1', storageKey: 'k2', isCurrent: true, levelId: 'l1', drawingType: 'MEP' },
  { id: 'd3', title: 'Site plan', projectId: 'p1', storageKey: 'k3', isCurrent: true },
];
const pin = (over: Partial<Pin>): Pin => ({
  locationId: 'loc1', name: 'Sleeve clash', posXNorm: 0.1, posYNorm: 0.1, pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '',
  captureCount: 0, linkedRecord: null, ...over,
}) as Pin;

function renderPage(route = '/projects/p1/drawings') {
  return renderWithProviders(<FloorPlanViewer />, { route, path: '/projects/:projectId/drawings' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getMembers).mockResolvedValue([{ userId: 'u1', firstName: 'Rahul', lastName: 'KP', email: 'r@x.com' }] as never);
  vi.mocked(projectsApi.getHierarchy).mockResolvedValue(hierarchy as never);
  vi.mocked(drawingsApi.listDrawings).mockResolvedValue(drawings as never);
  vi.mocked(drawingsApi.getDrawing).mockImplementation(async (_p, id) => ({ id, downloadUrl: id === 'd3' ? `https://s3/${id}.png` : `https://s3/${id}.pdf` }) as never);
  vi.mocked(drawingsApi.getPins).mockResolvedValue([
    pin({}),
    pin({ locationId: 'cam', name: 'Camera spot', purpose: 'camera_location' } as Partial<Pin>),
    pin({ locationId: 'p3', name: 'Page three snag', pageNumber: 3 }),
  ]);
  vi.mocked(drawingsApi.createPin).mockResolvedValue(pin({ locationId: 'new', name: 'New pin' }));
});

describe('FloorPlanViewer', () => {
  it('shows the empty state without plans', async () => {
    vi.mocked(drawingsApi.listDrawings).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No floor plans uploaded yet.')).toBeInTheDocument();
    expect(screen.getByText(/Upload a floor plan PDF, then click "Add pin"/)).toBeInTheDocument();
  });

  it('groups plans by building and level and hides camera pins', async () => {
    renderPage();
    expect(await screen.findByText('Villa A', { selector: 'summary' })).toBeInTheDocument();
    expect(screen.getByText('Unassigned', { selector: 'summary' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Pin Sleeve clash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pin Camera spot' })).not.toBeInTheDocument();
    expect(screen.getByTestId('viewer')).toHaveAttribute('data-pdf', 'true');
  });

  it('opens a non-PDF plan as an image', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Site plan' }));
    await waitFor(() => expect(screen.getByTestId('viewer')).toHaveAttribute('data-pdf', 'false'));
  });

  it('filters by drawing type', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'GF MEP' });
    await user.click(screen.getByRole('combobox', { name: 'Drawing type' }));
    await user.click(await screen.findByRole('option', { name: 'MEP' }));
    expect(screen.queryByRole('button', { name: 'GF architectural' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Site plan' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'GF MEP' })).toBeInTheDocument();
  });

  it('drops a pin pre-assigned to the chosen member on the current page', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Report 3 pages' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
    expect(screen.getByText('1 pin on this page (2 total)')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Pin assignee' }));
    await user.click(await screen.findByRole('option', { name: 'Rahul KP' }));
    await user.click(screen.getByRole('button', { name: '+ Add pin' }));
    await user.click(screen.getByRole('button', { name: 'Click plan' }));
    await waitFor(() => expect(drawingsApi.createPin).toHaveBeenCalledWith('p1', 'd1', { posXNorm: 0.4, posYNorm: 0.6, pageNumber: 3, assignedTo: 'u1' }));
    expect(await screen.findByText('Panel New pin')).toBeInTheDocument();
  });

  it('cancels placing mode', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('viewer');
    await user.click(screen.getByRole('button', { name: '+ Add pin' }));
    expect(screen.getByText('Click on the drawing to drop a pin')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('viewer')).toHaveAttribute('data-placing', 'false');
  });

  it('moves a pin and ignores other pin clicks meanwhile', async () => {
    vi.mocked(projectsApi.updateLocation).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Pin Sleeve clash' }));
    await user.click(screen.getByRole('button', { name: 'Move pin' }));
    expect(screen.getByText('Click the drawing to move "Sleeve clash"')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pin Sleeve clash' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Click plan' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc1', { posXNorm: 0.4, posYNorm: 0.6 }));
    await waitFor(() => expect(screen.queryByText(/Click the drawing to move/)).not.toBeInTheDocument());
  });

  it('opens the pin named in a deep link on its page', async () => {
    renderPage('/projects/p1/drawings?drawingId=d2&pinId=p3');
    expect(await screen.findByText('Panel Page three snag')).toBeInTheDocument();
    expect(drawingsApi.getPins).toHaveBeenCalledWith('p1', 'd2');
    expect(screen.getByTestId('viewer')).toHaveAttribute('data-page', '3');
  });

  it('deletes a plan after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(drawingsApi.deleteDrawing).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Site plan' });
    await user.click(screen.getAllByTitle('Delete drawing')[2]);
    expect(confirmDialog).toHaveBeenCalledWith('Delete "Site plan" and unplace every pin on it? This cannot be undone.');
    await waitFor(() => expect(drawingsApi.deleteDrawing).toHaveBeenCalledWith('p1', 'd3'));
  });

  it('bulk-deletes and reports errors', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(drawingsApi.bulkDeleteDrawings).mockRejectedValue(new Error('Forbidden'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Site plan' });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Site plan' }));
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 1 floor plan(s) and unplace every pin on them? This cannot be undone.');
    await waitFor(() => expect(drawingsApi.bulkDeleteDrawings).toHaveBeenCalledWith('p1', ['d3']));
    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
  });

  it('opens the upload form', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Upload plan/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Upload plan form');
  });
});
