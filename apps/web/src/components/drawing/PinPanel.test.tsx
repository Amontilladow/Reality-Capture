import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Pin } from '../../lib/api/drawings.api';
import type { ProjectMember } from '../../lib/api/projects.api';

vi.mock('../../lib/api/captures.api', () => ({ listCaptures: vi.fn(), uploadCapture: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ updateLocation: vi.fn(), archiveLocation: vi.fn(), convertPinToSnag: vi.fn() }));
vi.mock('../../lib/api/issues.api', () => ({ updateIssue: vi.fn() }));
vi.mock('../../lib/api/snagging.api', () => ({ updateSnagItem: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../captures/CaptureGrid', () => ({
  CaptureGrid: ({ captures }: { captures: unknown[] }) => <div data-testid="grid">{captures.length} captures</div>,
}));
vi.mock('../bim-viewer/ElementSearch', () => ({
  ElementSearch: ({ onSelect }: { onSelect: (el: unknown) => void }) => (
    <button onClick={() => onSelect({ id: 'el-2', ifcName: 'Door D1', ifcType: 'IFCDOOR' })}>pick door</button>
  ),
}));

import * as capturesApi from '../../lib/api/captures.api';
import * as projectsApi from '../../lib/api/projects.api';
import * as issuesApi from '../../lib/api/issues.api';
import * as snagApi from '../../lib/api/snagging.api';
import { confirmDialog } from '../../store/confirm.store';
import { PinPanel } from './PinPanel';

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function makePin(over: Partial<Pin> = {}): Pin {
  return {
    locationId: 'loc-1', name: 'Column C4', description: '', posXNorm: 0.5, posYNorm: 0.5, pageNumber: 1,
    createdVia: 'manual', createdAt: '2026-12-01T00:00:00Z', captureCount: 0, linkedRecord: null, purpose: 'issue',
    ...over,
  };
}

const members = [{ userId: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'ali@x.com' }] as ProjectMember[];

function renderPanel(pin: Pin | null, extra: Partial<{ onClose: () => void; onMove: (p: Pin) => void; onDeleted: () => void }> = {}) {
  const props = { onClose: vi.fn(), onMove: vi.fn(), onDeleted: vi.fn(), ...extra };
  wrap(<PinPanel projectId="p1" pin={pin} members={members} {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(capturesApi.listCaptures).mockResolvedValue({ data: [] } as never);
  vi.mocked(projectsApi.updateLocation).mockResolvedValue({} as never);
  vi.mocked(issuesApi.updateIssue).mockResolvedValue({} as never);
});

describe('PinPanel', () => {
  it('renders nothing without a pin', () => {
    renderPanel(null);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the pin and an empty history, querying captures for the pin location', async () => {
    renderPanel(makePin());
    expect(screen.getByRole('dialog', { name: 'Pin' })).toBeInTheDocument();
    expect(screen.getByText('Column C4')).toBeInTheDocument();
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument();
    expect(capturesApi.listCaptures).toHaveBeenCalledWith('p1', { locationId: 'loc-1', perPage: 50 });
    // no linked record -> no assignee picker
    expect(screen.queryByRole('combobox', { name: 'Assigned to' })).not.toBeInTheDocument();
  });

  it('renames the pin and its linked issue, defaulting blank titles to "Untitled pin"', async () => {
    const user = userEvent.setup();
    renderPanel(makePin({ linkedRecord: { type: 'issue', id: 'iss-1' } }));
    await user.click(screen.getByText('Column C4'));
    const input = screen.getByDisplayValue('Column C4');
    await user.clear(input);
    await user.type(input, '   {Enter}');
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-1', { name: 'Untitled pin' }));
    expect(issuesApi.updateIssue).toHaveBeenCalledWith('p1', 'iss-1', { title: 'Untitled pin' });
    expect(await screen.findByText('Untitled pin')).toBeInTheDocument();
  });

  it('Cancel discards a title edit and restores the saved title', async () => {
    const user = userEvent.setup();
    renderPanel(makePin());
    await user.click(screen.getByText('Column C4'));
    const input = screen.getByDisplayValue('Column C4');
    await user.type(input, ' changed');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Column C4')).toBeInTheDocument();
    expect(projectsApi.updateLocation).not.toHaveBeenCalled();
  });

  it('saves a note to the location only when there is no linked issue', async () => {
    const user = userEvent.setup();
    renderPanel(makePin());
    await user.click(screen.getByRole('button', { name: '+ Add a note' }));
    await user.type(screen.getByPlaceholderText('Add a note about this pin…'), 'Honeycombing');
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-1', { description: 'Honeycombing' }));
    expect(issuesApi.updateIssue).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Honeycombing' })).toBeInTheDocument();
  });

  it('links and unlinks a BIM element', async () => {
    const user = userEvent.setup();
    renderPanel(makePin());
    await user.click(screen.getByRole('button', { name: '+ Link to a BIM element' }));
    await user.click(screen.getByRole('button', { name: 'pick door' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-1', { elementId: 'el-2' }));
    expect(await screen.findByText('Door D1')).toBeInTheDocument();
    expect(screen.getByText('DOOR')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-1', { elementId: null }));
    expect(await screen.findByRole('button', { name: '+ Link to a BIM element' })).toBeInTheDocument();
  });

  it('shows View in 3D for a linked element with a model and guid', () => {
    renderPanel(makePin({ elementId: 'el-1', elementName: 'Wall', elementIfcType: 'IFCWALL', elementModelId: 'm1', elementGuid: 'g1' }));
    expect(screen.getByRole('link', { name: 'View in 3D' })).toHaveAttribute('href', '/projects/p1/bim/m1?guid=g1');
  });

  it('converts a linked issue into a snag and resets the assignee', async () => {
    const user = userEvent.setup();
    vi.mocked(projectsApi.convertPinToSnag).mockResolvedValue({ id: 'snag-5' } as never);
    renderPanel(makePin({ linkedRecord: { type: 'issue', id: 'iss-1' }, assignedTo: 'u1' }));
    expect(screen.getByRole('link', { name: 'View in Issues' })).toHaveAttribute('href', '/projects/p1/issues?issueId=iss-1');
    await user.click(screen.getByRole('button', { name: 'Mark as snag' }));
    await waitFor(() => expect(projectsApi.convertPinToSnag).toHaveBeenCalledWith('p1', 'loc-1'));
    expect(await screen.findByRole('link', { name: 'View in Snagging' })).toHaveAttribute('href', '/projects/p1/snagging?snagId=snag-5');
  });

  it('assigns a snag-linked pin through the snag record', async () => {
    const user = userEvent.setup();
    vi.mocked(snagApi.updateSnagItem).mockResolvedValue({} as never);
    renderPanel(makePin({ linkedRecord: { type: 'snag', id: 's1' } }));
    await user.click(screen.getByRole('combobox', { name: 'Assigned to' }));
    await user.click(await screen.findByRole('option', { name: 'Ali Hamad' }));
    await waitFor(() => expect(snagApi.updateSnagItem).toHaveBeenCalledWith('p1', 's1', { assignedTo: 'u1' }));
    expect(issuesApi.updateIssue).not.toHaveBeenCalled();
  });

  it('archives the pin only after confirmation', async () => {
    const user = userEvent.setup();
    vi.mocked(projectsApi.archiveLocation).mockResolvedValue({} as never);
    vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const props = renderPanel(makePin());
    await user.click(screen.getByRole('button', { name: /Delete/ }));
    expect(projectsApi.archiveLocation).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Delete/ }));
    await waitFor(() => expect(projectsApi.archiveLocation).toHaveBeenCalledWith('p1', 'loc-1'));
    await waitFor(() => expect(props.onDeleted).toHaveBeenCalled());
  });

  it('calls onMove and onClose', async () => {
    const user = userEvent.setup();
    const pin = makePin();
    const props = renderPanel(pin);
    await user.click(screen.getByRole('button', { name: 'Move' }));
    expect(props.onMove).toHaveBeenCalledWith(pin);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it('uploads a picked file as a 360 photo titled without its extension, and shows upload errors', async () => {
    const user = userEvent.setup();
    vi.mocked(capturesApi.uploadCapture).mockResolvedValueOnce({} as never).mockRejectedValueOnce(new Error('Too big'));
    const { container } = { container: document.body };
    renderPanel(makePin());
    await user.click(screen.getByLabelText('This is a 360° photo'));
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const photo = new File(['x'], 'level2.north.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [photo] } });
    await waitFor(() => expect(capturesApi.uploadCapture).toHaveBeenCalledWith('p1', photo, {
      captureType: 'photo_360', locationId: 'loc-1', title: 'level2.north',
    }));
    // the 360 flag resets after a successful upload
    await waitFor(() => expect(screen.getByLabelText('This is a 360° photo')).not.toBeChecked());

    const video = new File(['x'], 'walk.mp4', { type: 'video/mp4' });
    fireEvent.change(input, { target: { files: [video] } });
    expect(await screen.findByText('Too big')).toBeInTheDocument();
    expect(vi.mocked(capturesApi.uploadCapture).mock.calls[1][2]).toMatchObject({ captureType: 'video', title: 'walk' });
  });

  it('renders the capture grid when the pin has captures', async () => {
    vi.mocked(capturesApi.listCaptures).mockResolvedValue({ data: [{ id: 'c1' }, { id: 'c2' }] } as never);
    renderPanel(makePin());
    expect(await screen.findByTestId('grid')).toHaveTextContent('2 captures');
    expect(screen.getByText('History (2)')).toBeInTheDocument();
  });
});
