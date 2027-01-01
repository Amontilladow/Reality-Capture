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

  it('renders element details, properties (minus nulls), materials and classifications, but no construction status or quantities', async () => {
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(screen.getByText('Basic Wall 200')).toBeInTheDocument();
    expect(screen.getByText('WALL · Level 02')).toBeInTheDocument();
    expect(screen.getByText('Level 02 (BUILDINGSTOREY)')).toBeInTheDocument();
    for (const gone of ['Construction status', 'Quantities', 'In progress', '40%']) expect(screen.queryByText(gone)).not.toBeInTheDocument();
    expect(screen.getByText('FireRating')).toBeInTheDocument();
    expect(screen.getByText('true')).toBeInTheDocument();
    expect(screen.queryByText('Empty')).not.toBeInTheDocument();
    expect(screen.getByText('Material')).toBeInTheDocument();
    expect(screen.getByText('EF_25_10, Walls')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
    await waitFor(() => expect(bim.getIssuesForElement).toHaveBeenCalled());
    expect(screen.queryByText(/Open issues|Photos/)).not.toBeInTheDocument();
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Raise an issue here' }));
    expect(onRaiseIssue).toHaveBeenCalledOnce();
  });

  it('creates a new pin, defaulting a blank name to "Untitled pin"', async () => {
    const user = userEvent.setup();
    bim.createPinForElement.mockResolvedValue({} as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: '+ Create new pin' }));
    await user.click(screen.getByRole('button', { name: 'Create pin' }));
    await waitFor(() => expect(bim.createPinForElement).toHaveBeenCalledWith('p1', 'el-1', 'Untitled pin'));
  });

  it('says why a pin could not be created', async () => {
    const user = userEvent.setup();
    bim.createPinForElement.mockRejectedValue(new Error('Synthetic refusal'));
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: '+ Create new pin' }));
    await user.click(screen.getByRole('button', { name: 'Create pin' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Synthetic refusal');
  });

  it('links to a pin chosen in the search', async () => {
    const user = userEvent.setup();
    vi.mocked(projectsApi.updateLocation).mockResolvedValue({} as never);
    wrap(<PropertyPanel element={element()} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: '+ Link to a pin' }));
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
    await user.click(await screen.findByRole('button', { name: 'Mark as snag' }));
    await waitFor(() => expect(projectsApi.convertPinToSnag).toHaveBeenCalledWith('p1', 'loc-1'));
    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(projectsApi.updateLocation).toHaveBeenCalledWith('p1', 'loc-1', { elementId: null }));
  });

  it('links a snag pin to Snagging', () => {
    const el = element({ linkedPin: { locationId: 'loc-1', name: 'Pin A', drawingId: 'd1', linkedRecord: { type: 'snag', id: 's9' } } });
    wrap(<PropertyPanel element={el} loading={false} projectId="p1" onRaiseIssue={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'View in Snagging' })).toHaveAttribute('href', '/projects/p1/snagging?snagId=s9');
  });

  it('offers View on site and leaves quantity properties out', () => {
    const el = element({ properties: { 'Tekla Common.Class': 2, 'Tekla Quantity.Length': 3175, 'Qto_ColumnBaseQuantities.NetVolume': 1, description: 'SHS300' } });
    wrap(<PropertyPanel element={el} loading={false} projectId="p1" onRaiseIssue={vi.fn()} siteHref="/projects/p1/reality?element=g1" />);
    expect(screen.getByRole('link', { name: 'View on site' })).toHaveAttribute('href', '/projects/p1/reality?element=g1');
    expect(screen.getByText('Tekla Common.Class')).toBeInTheDocument();
    expect(screen.queryByText(/Tekla Quantity|Qto_/)).not.toBeInTheDocument();
    expect(screen.getByText('Design data').closest('details')).not.toHaveAttribute('open');
  });
});
