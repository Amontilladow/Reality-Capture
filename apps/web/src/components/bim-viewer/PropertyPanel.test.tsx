import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { BimElementDetail } from '../../lib/api/bim.api';

vi.mock('../../lib/api/bim.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api/bim.api')>();
  return {
    ...actual,
    getCapturesForElement: vi.fn(),
    getIssuesForElement: vi.fn(),
    createPinForElement: vi.fn(),
    updateElementStatus: vi.fn(),
    getElementStatusHistory: vi.fn(),
  };
});
vi.mock('../../lib/api/projects.api', () => ({
  updateLocation: vi.fn(),
  convertPinToSnag: vi.fn(),
}));
vi.mock('./PinSearch', () => ({
  PinSearch: ({ onSelect }: { onSelect: (pin: unknown) => void }) => (
    <button onClick={() => onSelect({ locationId: 'loc-7', name: 'Pin 7' })}>choose pin 7</button>
  ),
}));

import * as bimApi from '../../lib/api/bim.api';
import * as projectsApi from '../../lib/api/projects.api';
import { PropertyPanel } from './PropertyPanel';

const bim = vi.mocked(bimApi);

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function element(over: Partial<BimElementDetail> = {}): BimElementDetail {
  return {
    id: 'el-1', ifcGuid: '2O2Fr$t4X7Zf8NOew3FLOH', ifcType: 'IFCWALL', ifcName: 'Basic Wall 200',
    ifcDescription: null, spatialNodeName: 'Level 02', spatialNodeType: 'IFCBUILDINGSTOREY',
    constructionStatus: 'in_progress', completionPct: 40,
    properties: { FireRating: '2HR', LoadBearing: true, Empty: null },
    quantities: [{ name: 'NetArea', value: 12345.5, unit: 'm2' }, { name: 'Length', value: null, unit: null }] as never,
    materials: [{ name: 'Concrete C40', category: null }] as never,
    classifications: [{ system: 'Uniclass', code: 'EF_25_10', name: 'Walls' }, { system: 'Omni', code: null, name: null }] as never,
    linkedPin: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  bim.getCapturesForElement.mockResolvedValue([]);
  bim.getIssuesForElement.mockResolvedValue([]);
  bim.getElementStatusHistory.mockResolvedValue([]);
});

describe('PropertyPanel', () => {
  it('shows loading and empty-selection messages', () => {
    const { rerender } = wrap(<PropertyPanel element={null} loading projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(screen.getByText('Loading properties…')).toBeInTheDocument();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><PropertyPanel element={null} loading={false} projectId="p1" onRaiseIssue={vi.fn()} /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Select an element in the viewer/)).toBeInTheDocument();
  });

  it('renders element details, properties (minus nulls), quantities, materials and classifications', async () => {
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(screen.getByText('Basic Wall 200')).toBeInTheDocument();
    expect(screen.getByText('WALL')).toBeInTheDocument();
    expect(screen.getByText('Level 02 (BUILDINGSTOREY)')).toBeInTheDocument();
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByText('FireRating')).toBeInTheDocument();
    expect(screen.getByText('true')).toBeInTheDocument();
    expect(screen.queryByText('Empty')).not.toBeInTheDocument();
    expect(screen.getByText(`${(12345.5).toLocaleString()} m2`)).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Material')).toBeInTheDocument();
    expect(screen.getByText('EF_25_10, Walls')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(await screen.findByText('No open issues linked to this element.')).toBeInTheDocument();
    expect(screen.getByText('Open issues (0)')).toBeInTheDocument();
    expect(bim.getIssuesForElement).toHaveBeenCalledWith('el-1');
    expect(bim.getCapturesForElement).toHaveBeenCalledWith('p1', 'el-1');
  });

  it('unwraps properties stored as a JSON string instead of listing its characters', () => {
    wrap(
      <PropertyPanel
        element={element({ properties: '{"Mark":"W-12"}' as unknown as Record<string, unknown> })}
        loading={false} projectId="p1" onRaiseIssue={vi.fn()}
      />,
    );
    expect(screen.getByText('Mark')).toBeInTheDocument();
    expect(screen.getByText('W-12')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('lists linked issues and captures', async () => {
    bim.getIssuesForElement.mockResolvedValue([
      { id: 'i1', issueNumber: 'ISS-004', title: 'Crack in wall', status: 'open', priority: 'high', assignedToName: 'Ali' },
    ] as never);
    bim.getCapturesForElement.mockResolvedValue([
      { id: 'c1', title: '', capturedAt: '2026-12-01T10:00:00Z', capturedByName: 'Rahul' },
    ] as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(await screen.findByText('Crack in wall')).toBeInTheDocument();
    expect(screen.getByText('ISS-004')).toBeInTheDocument();
    expect(screen.getByText('Assigned: Ali')).toBeInTheDocument();
    expect(screen.getByText('Untitled capture')).toBeInTheDocument();
    expect(screen.getByText(/· Rahul/)).toBeInTheDocument();
    expect(screen.getByText('Photos (1)')).toBeInTheDocument();
  });

  it('calls onRaiseIssue', async () => {
    const onRaiseIssue = vi.fn();
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={onRaiseIssue} />);
    await userEvent.click(screen.getByRole('button', { name: '+ Raise an issue here' }));
    expect(onRaiseIssue).toHaveBeenCalledOnce();
  });

  it('creates a new pin, defaulting a blank name to "Untitled pin"', async () => {
    const user = userEvent.setup();
    bim.createPinForElement.mockResolvedValue({} as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '+ Create new pin' }));
    await user.click(screen.getByRole('button', { name: 'Create pin' }));
    await waitFor(() => expect(bim.createPinForElement).toHaveBeenCalledWith('p1', 'el-1', 'Untitled pin'));
  });

  it('links to a pin chosen in the search', async () => {
    const user = userEvent.setup();
    vi.mocked(projectsApi.updateLocation).mockResolvedValue({} as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '+ Link to a pin' }));
    await user.click(screen.getByRole('button', { name: 'choose pin 7' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-7', { elementId: 'el-1' }));
  });

  it('unlinks a linked pin and converts its issue to a snag', async () => {
    const user = userEvent.setup();
    vi.mocked(projectsApi.updateLocation).mockResolvedValue({} as never);
    vi.mocked(projectsApi.convertPinToSnag).mockResolvedValue({} as never);
    const el = element({ linkedPin: { locationId: 'loc-1', name: '', drawingId: 'd1', linkedRecord: { type: 'issue', id: 'iss-1' } } });
    wrap(<PropertyPanel element={el} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(screen.getByText('Untitled pin')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View in Issues' })).toHaveAttribute('href', '/projects/p1/issues?issueId=iss-1');
    await user.click(screen.getByRole('button', { name: 'Mark as snag' }));
    await waitFor(() => expect(projectsApi.convertPinToSnag).toHaveBeenCalledWith('p1', 'loc-1'));
    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-1', { elementId: null }));
  });

  it('links a snag pin to Snagging', () => {
    const el = element({ linkedPin: { locationId: 'loc-1', name: 'Pin A', drawingId: 'd1', linkedRecord: { type: 'snag', id: 's9' } } });
    wrap(<PropertyPanel element={el} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'View in Snagging' })).toHaveAttribute('href', '/projects/p1/snagging?snagId=s9');
  });

  it('updates construction status with completion %, and shows an error on failure', async () => {
    const user = userEvent.setup();
    bim.updateElementStatus.mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce({} as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Update' }));
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Complete' }));
    const pct = screen.getByLabelText('Completion %');
    await user.clear(pct);
    await user.type(pct, '100');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Failed to update status. Try again.')).toBeInTheDocument();
    expect(bim.updateElementStatus).toHaveBeenCalledWith('p1', 'el-1', { status: 'complete', completionPct: 100, captureId: undefined });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
  });

  it('shows status history on demand', async () => {
    const user = userEvent.setup();
    bim.getElementStatusHistory.mockResolvedValue([
      { id: 'h1', toStatus: 'in_progress', completionPct: 40, performedByName: 'Sara', createdAt: '2026-12-01T10:00:00Z', captureTitle: 'Photo 1' },
    ] as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(bim.getElementStatusHistory).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Show history' }));
    expect(await screen.findByText('in progress')).toBeInTheDocument();
    expect(screen.getByText(/evidence: Photo 1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide history' })).toBeInTheDocument();
  });
});
