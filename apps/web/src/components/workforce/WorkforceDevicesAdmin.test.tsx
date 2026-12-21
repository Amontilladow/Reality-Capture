import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  listWorkforceDevices: vi.fn(),
  getMyTeam: vi.fn(),
  createWorkforceEnrollmentCode: vi.fn(),
  revokeWorkforceDevice: vi.fn(),
}));
vi.mock('../../lib/api/workforce.api', () => api);
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn(async () => true) }));

import { WorkforceDevicesAdmin } from './WorkforceDevicesAdmin';
import { deviceState, WORKFORCE_AGENT_INSTALLER_URL } from './device-state';

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WorkforceDevicesAdmin /></QueryClientProvider>,
);

const base = { platform: 'windows', agentVersion: '0.1.0', osVersion: 'Windows 11', enrolledAt: '2026-12-20T08:00:00Z', isActive: true, revokedAt: null, userEmail: 'r@m4.com' };

describe('Capture PCs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getMyTeam.mockResolvedValue([{ userId: 'u-7', name: 'Rahul K', companyRole: 'bim_coordinator' }]);
  });

  it('says plainly that nothing is captured until a PC is enrolled, and links the Windows installer', async () => {
    api.listWorkforceDevices.mockResolvedValue([]);
    show();
    expect(await screen.findByText(/No PC enrolled yet, so nothing is being captured/)).toBeTruthy();
    expect(screen.getByText(/Using the M4OS website\s+records nothing/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Download installer/ }).getAttribute('href')).toBe(WORKFORCE_AGENT_INSTALLER_URL);
  });

  it('creates a one-time code for the chosen employee and shows it once', async () => {
    api.listWorkforceDevices.mockResolvedValue([]);
    api.createWorkforceEnrollmentCode.mockResolvedValue({ code: 'K7Q2-9MXA-4TRB-H3ZP', expiresAt: '2026-12-27T08:00:00Z', installerUrl: WORKFORCE_AGENT_INSTALLER_URL, employee: { id: 'u-7', name: 'Rahul K' } });
    show();
    const button = await screen.findByRole('button', { name: 'Create enrollment code' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(api.getMyTeam).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('combobox', { name: 'Employee' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Rahul K' }));
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(api.createWorkforceEnrollmentCode).toHaveBeenCalledWith('u-7'));
    expect(await screen.findByText('K7Q2-9MXA-4TRB-H3ZP')).toBeTruthy();
  });

  it('lists PCs with their reporting state and removes one after confirmation', async () => {
    api.listWorkforceDevices.mockResolvedValue([
      { ...base, id: 'd-1', userId: 'u-7', userName: 'Rahul K', hostname: 'DRAFT-07', lastSeenAt: new Date().toISOString() },
      { ...base, id: 'd-2', userId: 'u-8', userName: 'Sara M', hostname: 'BIM-02', lastSeenAt: '2026-12-01T08:00:00Z' },
    ]);
    api.revokeWorkforceDevice.mockResolvedValue({});
    show();
    expect(await screen.findByText('Reporting')).toBeTruthy();
    expect(screen.getByText('Not reporting')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    await waitFor(() => expect(api.revokeWorkforceDevice).toHaveBeenCalledWith('d-1'));
  });

  it('works out the reporting state from the last report', () => {
    const now = Date.parse('2026-12-20T10:00:00Z');
    expect(deviceState({ revokedAt: null, isActive: true, lastSeenAt: '2026-12-20T09:50:00Z' }, now)).toBe('online');
    expect(deviceState({ revokedAt: null, isActive: true, lastSeenAt: '2026-12-20T09:00:00Z' }, now)).toBe('offline');
    expect(deviceState({ revokedAt: null, isActive: true, lastSeenAt: null }, now)).toBe('never');
    expect(deviceState({ revokedAt: '2026-12-20T09:00:00Z', isActive: false, lastSeenAt: null }, now)).toBe('removed');
  });
});
