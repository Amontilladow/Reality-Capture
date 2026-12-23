import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/render';
import CadWorkstationsPage from './CadWorkstationsPage';
import * as cad from '../lib/api/cad-agents.api';
import { confirmDialog } from '../store/confirm.store';

vi.mock('../lib/api/cad-agents.api', () => ({
  cancelCadJob: vi.fn(), createEnrollmentCode: vi.fn(), listCadAgents: vi.fn(), listCadQueue: vi.fn(), retryCadJob: vi.fn(), revokeCadAgent: vi.fn(), updateCadAgent: vi.fn(),
}));
vi.mock('../store/confirm.store', () => ({ confirmDialog: vi.fn() }));

const policy = { workingHoursStart: '07:00', workingHoursEnd: '19:00', idleMinutes: 5, minFreeMemoryMb: 2048 };
const agents = [
  { id: 'a1', name: 'BIM-PC-01', enabled: true, online: true, availability: 'BUSY', availabilityReason: 'RUNNING_JOB', currentJobFilename: 'plot.dxf', cpuLoadPct: 55, memoryAvailableMb: 4096, autocadProduct: 'AutoCAD 2024', agentVersion: '1.2.0', lastHeartbeatAt: '2026-12-22T08:00:00Z', policy },
  { id: 'a2', name: 'BIM-PC-02', enabled: true, online: false, availability: 'AVAILABLE', policy },
  { id: 'a3', name: 'Old PC', enabled: true, online: false, revokedAt: '2026-12-01T00:00:00Z', revokedReason: 'Laptop returned', policy },
];
const jobs = [
  { id: 'j1', status: 'WAITING', statusLabel: 'Waiting', sourceFilename: 'parcel-12.dxf', attempt: 1, maxAttempts: 3 },
  { id: 'j2', status: 'FAILED', statusLabel: 'Failed', sourceFilename: 'parcel-13.dxf', attempt: 3, maxAttempts: 3, agentName: 'BIM-PC-01', qcErrorCount: 4, errorMessage: 'QC tool crashed' },
];

function renderPage() {
  return renderWithProviders(<CadWorkstationsPage />, { route: '/projects/p1/cad-workstations', path: '/projects/:projectId/cad-workstations' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(cad.listCadAgents).mockResolvedValue(agents as never);
  vi.mocked(cad.listCadQueue).mockResolvedValue(jobs as never);
  vi.mocked(cad.updateCadAgent).mockResolvedValue({} as never);
});

describe('CadWorkstationsPage', () => {
  it('summarises workstations and shows each state', async () => {
    renderPage();
    const ws = screen.getByRole('region', { name: 'Workstations' });
    expect(await within(ws).findByText('Running a job')).toBeInTheDocument();
    expect(within(ws).getByText('Offline')).toBeInTheDocument();
    expect(within(ws).getByText('Revoked')).toBeInTheDocument();
    expect(within(ws).getByText(/now: plot.dxf · CPU 55% · 4.0 GB free/)).toBeInTheDocument();
    expect(within(ws).getByText(/Revoked .*: Laptop returned/)).toBeInTheDocument();
    expect(within(ws).getAllByText(/AutoCAD not detected · never seen/)).toHaveLength(2);
    const figure = (label: string) => screen.getByText(label, { selector: '.text-ink-500' }).nextElementSibling?.textContent;
    expect(figure('Workstations')).toBe('2');
    expect(figure('Online')).toBe('1');
    expect(figure('Running')).toBe('1');
    expect(figure('In queue')).toBe('2');
  });

  it('creates a one-time enrollment code', async () => {
    vi.mocked(cad.createEnrollmentCode).mockResolvedValue({ code: 'ENR-4321', expiresAt: '2026-12-24T00:00:00Z' } as never);
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByPlaceholderText("Label (e.g. Moe's workstation)"), ' BIM-PC-03 ');
    await user.click(screen.getByRole('button', { name: 'Create enrollment code' }));
    expect(await screen.findByText('ENR-4321')).toBeInTheDocument();
    expect(cad.createEnrollmentCode).toHaveBeenCalledWith('BIM-PC-03');
    expect(screen.getByText(/\/CODE=ENR-4321/)).toBeInTheDocument();
  });

  it('disables and revokes a workstation after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(cad.revokeCadAgent).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText('BIM-PC-01')).closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(cad.updateCadAgent).toHaveBeenCalledWith('a1', { enabled: false }));
    await user.click(within(row).getByRole('button', { name: 'Revoke' }));
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toMatch(/^Revoke BIM-PC-01\?/);
    await waitFor(() => expect(cad.revokeCadAgent).toHaveBeenCalledWith('a1', 'Revoked from CAD workstations page'));
  });

  it('edits a scheduling policy', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText('BIM-PC-02')).closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Scheduling policy' }));
    const idle = within(row).getByLabelText('Idle after (minutes)');
    await user.clear(idle);
    await user.type(idle, '15');
    await user.click(within(row).getByRole('button', { name: 'Save policy' }));
    await waitFor(() => expect(cad.updateCadAgent).toHaveBeenCalledWith('a2', { policy: { ...policy, idleMinutes: 15 } }));
  });

  it('retries a failed job and cancels a waiting one', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(cad.retryCadJob).mockResolvedValue({} as never);
    vi.mocked(cad.cancelCadJob).mockRejectedValue(new Error('Job already finished'));
    const user = userEvent.setup();
    renderPage();
    const jobsSection = screen.getByRole('region', { name: 'Jobs' });
    const failed = (await within(jobsSection).findByText('parcel-13.dxf')).closest('li') as HTMLElement;
    expect(within(failed).getByText('attempt 3/3 · BIM-PC-01 · 4 QC errors')).toBeInTheDocument();
    expect(within(failed).getByText('QC tool crashed')).toBeInTheDocument();
    await user.click(within(failed).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(vi.mocked(cad.retryCadJob).mock.calls[0][0]).toBe('j2'));
    const waiting = within(jobsSection).getByText('parcel-12.dxf').closest('li') as HTMLElement;
    await user.click(within(waiting).getByRole('button', { name: 'Cancel' }));
    expect(confirmDialog).toHaveBeenCalledWith('Cancel the CAD job for parcel-12.dxf?');
    expect(await screen.findByText('Job already finished')).toBeInTheDocument();
  });

  it('switches the job view', async () => {
    vi.mocked(cad.listCadQueue).mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Failed or review' }));
    await waitFor(() => expect(cad.listCadQueue).toHaveBeenLastCalledWith('failed'));
    expect(await screen.findByText('Nothing here.')).toBeInTheDocument();
    expect(screen.getByText('In queue', { selector: '.text-ink-500' }).nextElementSibling).toHaveTextContent('-');
  });
});
