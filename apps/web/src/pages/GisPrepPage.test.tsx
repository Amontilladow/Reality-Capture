import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GisPrepPage from './GisPrepPage';
import * as gisApi from '../lib/api/gis-prep.api';
import { useAuthStore } from '../store/auth.store';
import { confirmDialog } from '../store/confirm.store';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => ({
  stubAll: (real: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn() : v])),
}));
vi.mock('../lib/api/gis-prep.api', async (orig) => h.stubAll(await orig()));
vi.mock('../lib/api/projects.api', () => ({ getProject: vi.fn().mockResolvedValue({ id: 'p1', name: 'Masdar Block C' }) }));
vi.mock('../components/gis/CadQcPanel', () => ({
  CadQcPanel: (p: { gisFinished: boolean; hasPreparedDxf: boolean }) => <div>cad-qc finished={String(p.gisFinished)} dxf={String(p.hasPreparedDxf)}</div>,
}));
vi.mock('../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../lib/drawing-format', async (orig) => ({ ...(await orig<typeof import('../lib/drawing-format')>()), detectDrawingFormat: vi.fn().mockResolvedValue('DXF') }));

const baseJob = {
  id: 'j1', companyId: 'c1', projectId: 'p1', profile: 'bdms_building', sourceFilename: 'floor-g.dxf', sourceStorageKey: 'k',
  status: 'PREPARED_WITH_WARNINGS', counts: { errors: 1, warnings: 3, openDecisions: 2 }, settings: { profile: 'bdms_building', strict: true },
  outputs: [{ path: 'output/floor-g.dxf', url: 'https://x/floor-g.dxf' }, { path: 'qc_report.html', url: 'https://x/qc.html' }],
  createdBy: 'u1', createdAt: '2026-12-01T10:00:00Z',
} as unknown as gisApi.GisPrepJob;

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/gis-prep']}>
        <Routes><Route path="/projects/:projectId/gis-prep" element={<GisPrepPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function chooseFile(name = 'floor.dxf', size = 1000) {
  const f = new File(['0\nSECTION'], name);
  Object.defineProperty(f, 'size', { value: size });
  fireEvent.change(screen.getByLabelText('Drawing file (DXF or DWG)'), { target: { files: [f] } });
  return f;
}

describe('GisPrepPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'civil_engineer' } as never, accessToken: 't', isHydrated: true });
    vi.mocked(gisApi.listGisPrepJobs).mockResolvedValue([]);
  });

  it('labels everything provisional and shows an empty job list', async () => {
    renderPage();
    expect(await screen.findByText('No GIS preparation jobs yet.')).toBeInTheDocument();
    expect(screen.getByText(/PROVISIONAL: NOT ADM-VALIDATED/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Convert to GIS draft' })).toBeInTheDocument();
    // Only company admins see the workstation link.
    expect(screen.queryByRole('link', { name: 'CAD workstations' })).toBeNull();
  });

  it('shows the CAD workstations link to a company admin', async () => {
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'company_admin' } as never });
    renderPage();
    expect(await screen.findByRole('link', { name: 'CAD workstations' })).toHaveAttribute('href', '/projects/p1/cad-workstations');
  });

  it('refuses to start without a drawing', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Convert to GIS draft' }));
    expect(await screen.findByText('Choose a DXF or DWG drawing first.')).toBeInTheDocument();
    expect(gisApi.uploadAndCreateGisPrepJob).not.toHaveBeenCalled();
  });

  it('reports malformed control points and conversion input problems before uploading', async () => {
    renderPage();
    await screen.findByText('No GIS preparation jobs yet.');
    chooseFile();
    fireEvent.change(screen.getByRole('textbox', { name: /Control points/ }), { target: { value: '1 2 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Convert to GIS draft' }));
    expect(await screen.findByText('Control point line "1 2 3" must have 4 numbers: x y E N')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: /Control points/ }), { target: { value: '' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 1'), { target: { value: 'two' } });
    fireEvent.click(screen.getByRole('button', { name: 'Convert to GIS draft' }));
    expect(await screen.findByText(/Building: a whole number 1, 2, 3/)).toBeInTheDocument();
    expect(gisApi.uploadAndCreateGisPrepJob).not.toHaveBeenCalled();
  });

  it('builds conversion settings, upper-casing location names and parsing control points', async () => {
    vi.mocked(gisApi.uploadAndCreateGisPrepJob).mockResolvedValue({ ...baseJob, id: 'new' });
    vi.mocked(gisApi.getGisPrepJob).mockResolvedValue({ ...baseJob, id: 'new' });
    renderPage();
    await screen.findByText('No GIS preparation jobs yet.');
    const file = chooseFile();
    expect(await screen.findByRole('status')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. KHALIFA CITY'), { target: { value: 'khalifa city' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Control points/ }), { target: { value: '0,0 300000,2700000\n10 0 300010 2700000' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Unit number/ }), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'I confirm the control-point transformation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Convert to GIS draft' }));
    await waitFor(() => expect(gisApi.uploadAndCreateGisPrepJob).toHaveBeenCalled());
    const [pid, sentFile, settings] = vi.mocked(gisApi.uploadAndCreateGisPrepJob).mock.calls[0];
    expect(pid).toBe('p1');
    expect(sentFile).toBe(file);
    expect(settings).toMatchObject({
      mode: 'convert', profile: 'bdms_building', single_unit_number: '3', source_units: 'auto', wall_layers: [],
      metadata: { zone_name: 'KHALIFA CITY' },
      crs: { control_points: [[[0, 0], [300000, 2700000]], [[10, 0], [300010, 2700000]]], confirm_transformation: true },
    });
  });

  it('builds prepare settings for an SDD planning drawing with its chosen categories', async () => {
    vi.mocked(gisApi.uploadAndCreateGisPrepJob).mockResolvedValue({ ...baseJob, id: 'new' });
    vi.mocked(gisApi.getGisPrepJob).mockResolvedValue({ ...baseJob, id: 'new' });
    renderPage();
    await screen.findByText('No GIS preparation jobs yet.');
    fireEvent.click(screen.getByRole('radio', { name: 'Check an existing GIS drawing' }));
    fireEvent.click(screen.getByRole('radio', { name: 'ADM SDD planning v1.18.2' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Roads' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Units confirmed (metres)' }));
    chooseFile();
    fireEvent.click(screen.getByRole('button', { name: 'Prepare for GIS' }));
    await waitFor(() => expect(gisApi.uploadAndCreateGisPrepJob).toHaveBeenCalled());
    expect(vi.mocked(gisApi.uploadAndCreateGisPrepJob).mock.calls[0][2]).toEqual({
      profile: 'sdd_planning', strict: true, categories: ['plot', 'roads'], metadata: {},
      crs: { source_crs: null, source_confirmed: false }, units_confirmed_metres: true,
    });
  });

  it('warns and disables the upload for a drawing over the size limit', async () => {
    renderPage();
    await screen.findByText('No GIS preparation jobs yet.');
    chooseFile('huge.dxf', gisApi.GIS_PREP_MAX_UPLOAD_BYTES + 1);
    expect(screen.getByRole('alert')).toHaveTextContent(`over the ${gisApi.GIS_PREP_MAX_UPLOAD_MB} MB limit`);
    expect(screen.getByRole('button', { name: 'Convert to GIS draft' })).toBeDisabled();
  });

  it('lists jobs with their counts and opens the job detail with findings and downloads', async () => {
    vi.mocked(gisApi.listGisPrepJobs).mockResolvedValue([baseJob]);
    vi.mocked(gisApi.getGisPrepJob).mockResolvedValue({
      ...baseJob,
      report: {
        findings: [
          { rule_id: 'R1', severity: 'ERROR', message: 'Open polyline', action: 'Close it', layer: 'SPACE', handle: 'A1' },
          { rule_id: 'R2', severity: 'INFO', message: 'Just info', action: '-' },
        ],
        review_queue: { unresolved_layers: [{ source_layer: 'A-WALL', entity_count: 12, suggestions: ['Wall'] }] },
      },
    } as never);
    renderPage();
    expect(await screen.findByText('1 / 3 / 2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('floor-g.dxf'));
    expect(await screen.findByText('Findings (1, blocking first)')).toBeInTheDocument();
    expect(screen.getByText('Open polyline')).toBeInTheDocument();
    expect(screen.queryByText('Just info')).toBeNull();
    expect(screen.getByText(/Layer mapping decisions \(1 unresolved\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'floor-g.dxf' })).toHaveAttribute('href', 'https://x/floor-g.dxf');
    expect(screen.getByText('cad-qc finished=true dxf=true')).toBeInTheDocument();
  });

  it('re-runs a job with the chosen layer mapping merged into its settings', async () => {
    vi.mocked(gisApi.listGisPrepJobs).mockResolvedValue([baseJob]);
    vi.mocked(gisApi.getGisPrepJob).mockResolvedValue({
      ...baseJob, settings: { profile: 'bdms_building', layer_mapping: { OLD: 'Keep' } },
      report: { review_queue: { unresolved_layers: [{ source_layer: 'A-WALL', entity_count: 12, suggestions: [] }] } },
    } as never);
    vi.mocked(gisApi.rerunGisPrepJob).mockResolvedValue({ ...baseJob, id: 'j2' });
    renderPage();
    fireEvent.click(await screen.findByText('floor-g.dxf'));
    fireEvent.change(await screen.findByPlaceholderText('ADM layer or __exclude__'), { target: { value: 'Wall' } });
    fireEvent.click(screen.getByRole('button', { name: 'Re-run with these decisions' }));
    await waitFor(() => expect(gisApi.rerunGisPrepJob).toHaveBeenCalledWith('p1', 'j1', { profile: 'bdms_building', layer_mapping: { OLD: 'Keep', 'A-WALL': 'Wall' } }));
  });

  it('shows a conversion report with its review items', async () => {
    vi.mocked(gisApi.listGisPrepJobs).mockResolvedValue([baseJob]);
    vi.mocked(gisApi.getGisPrepJob).mockResolvedValue({
      ...baseJob,
      report: {
        kind: 'conversion', status: 'Draft generated', blockers: ['Plot number missing'], identifiers_missing: ['plot_number'],
        result: { Spaces: 4 }, missing_mandatory: [], georeferencing: { status: 'NOT_GEOREFERENCED', messages: ['No control points.'] },
        features: [
          { id: 'SP-1', layer: 'Space', status: 'GENERATED_REQUIRES_REVIEW', reasons: ['Name guessed'], attributes: { SPACEUSAGE: { value: 'Kitchen', provenance: '', note: '' } } },
          { id: 'SP-2', layer: 'Space', status: 'AUTO_GENERATED_HIGH_CONFIDENCE', reasons: [], attributes: {} },
        ],
      },
    } as never);
    renderPage();
    fireEvent.click(await screen.findByText('floor-g.dxf'));
    expect(await screen.findByText('Draft generated')).toBeInTheDocument();
    expect(screen.getByText('Plot number missing')).toBeInTheDocument();
    expect(screen.getByText('Blocked until provided (never guessed): plot_number')).toBeInTheDocument();
    expect(screen.getByText('Items requiring review (1)')).toBeInTheDocument();
    expect(screen.getByText('Georeferencing: NOT_GEOREFERENCED: No control points.')).toBeInTheDocument();
    // Re-run stays disabled until a decision is made.
    expect(screen.getByRole('button', { name: 'Re-run with these decisions' })).toBeDisabled();
  });

  it('deletes a job only after confirmation', async () => {
    vi.mocked(gisApi.listGisPrepJobs).mockResolvedValue([baseJob]);
    vi.mocked(gisApi.deleteGisPrepJob).mockResolvedValue({ message: 'ok' });
    vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderPage();
    const del = await screen.findByRole('button', { name: /Delete/ });
    fireEvent.click(del);
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
    expect(gisApi.deleteGisPrepJob).not.toHaveBeenCalled();
    fireEvent.click(del);
    await waitFor(() => expect(gisApi.deleteGisPrepJob).toHaveBeenCalledWith('p1', 'j1'));
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toBe('Delete the GIS preparation job for "floor-g.dxf"? This cannot be undone.');
  });

  it('bulk-deletes selected jobs', async () => {
    vi.mocked(gisApi.listGisPrepJobs).mockResolvedValue([baseJob]);
    vi.mocked(gisApi.bulkDeleteGisPrepJobs).mockResolvedValue({ deleted: 1, failed: 0 } as never);
    vi.mocked(confirmDialog).mockResolvedValue(true);
    renderPage();
    await screen.findByText('floor-g.dxf');
    fireEvent.click(screen.getByRole('button', { name: 'Select jobs' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select floor-g.dxf' }));
    expect(screen.getByText('1 job selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Delete selected/ }));
    await waitFor(() => expect(gisApi.bulkDeleteGisPrepJobs).toHaveBeenCalledWith('p1', ['j1']));
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toBe('Delete 1 GIS preparation job? This cannot be undone.');
  });
});
