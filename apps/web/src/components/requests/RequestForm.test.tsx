import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { getSig } = vi.hoisted(() => ({ getSig: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,AAAA' }) as { dataUrl: string } | null) }));
const createRequest = vi.fn(async () => ({ id: 'r1' }));
vi.mock('../../lib/api/requests.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/requests.api')>()),
  createRequest: (b: unknown) => (createRequest as unknown as (x: unknown) => unknown)(b),
  editRequest: vi.fn(),
  getEmployeeProfile: async () => ({ employeeNo: 'M-1' }),
  getSignature: () => getSig(),
}));
vi.mock('../../lib/api/projects.api', () => ({ listProjects: async () => ({ data: [] }) }));

import { RequestForm } from './RequestForm';
import { useAuthStore } from '../../store/auth.store';
import type { RequestMeta, RequestType } from '../../lib/api/requests.api';

const meta = {
  types: [], leaveTypes: ['annual'], myRoles: [], itBundles: { new_joiner: { label: 'New joiner', items: ['email_id', 'sim_card'] } },
  teams: { civil: 'Civil Team', mep: 'MEP Team' },
  itItems: {
    email_id: { group: 'software', label: 'Request for Email ID' },
    desktop_pc: { group: 'hardware', label: 'Request for Desktop PC' },
    laptop: { group: 'hardware', label: 'Request for Laptop' },
    desktop_laptop: { group: 'hardware', label: 'Request for Desktop / Laptop', legacy: true },
    cabling: { group: 'hardware', label: 'Cabling work' },
    monitor: { group: 'hardware', label: 'Monitor / Screen', extra: true },
    portable_hdd: { group: 'hardware', label: 'Portable Hard Disk', extra: true },
    screen_extender: { group: 'hardware', label: 'Laptop Screen Extender', extra: true },
    headphones: { group: 'hardware', label: 'Headphones', extra: true },
    ups: { group: 'hardware', label: 'UPS', extra: true },
  },
} as unknown as RequestMeta;
const itType = { id: 't', slug: 'it-service', name: 'IT Service Request', kind: 'it', formCode: null, brand: 'mfour', fields: [], chain: [], isActive: true, sortOrder: 0 } as RequestType;

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RequestForm type={itType} meta={meta} onClose={() => undefined} onCreated={() => undefined} />
  </QueryClientProvider>,
);
const login = (firstName: string, lastName: string) => useAuthStore.setState({ user: { id: 'u1', email: 'a@x.co', companyId: 'c', companyRole: 'project_manager', firstName, lastName, pendingApproval: false, onboardingCompleted: true } as never, accessToken: 't', isHydrated: true });

beforeEach(() => { createRequest.mockClear(); login('Rita', 'Naser'); getSig.mockResolvedValue({ dataUrl: 'data:image/png;base64,AAAA' }); });

describe('IT request form', () => {
  it('shows the signed-in requester, read-only, taken from the profile', () => {
    open();
    const field = screen.getByLabelText('Requested by') as HTMLInputElement;
    expect(field.value).toBe('Rita Naser');
    expect(field.readOnly).toBe(true);
  });

  it('names the problem and blocks submitting when the profile has no name', () => {
    login('', '');
    open();
    expect(screen.getByText(/profile has no name/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit request/i })).toBeDisabled();
  });

  it('offers Desktop PC and Laptop as two separate options, selectable independently, and hides the old combined one', async () => {
    const user = userEvent.setup(); open();
    const desktop = screen.getByRole('checkbox', { name: /Desktop PC/ }); const laptop = screen.getByRole('checkbox', { name: /^Laptop\s?Portable/ });
    expect(desktop).not.toBe(laptop);
    expect(screen.queryByText(/Desktop \/ Laptop/)).not.toBeInTheDocument();
    await user.click(desktop);
    expect(desktop).toBeChecked(); expect(laptop).not.toBeChecked();
    await user.click(laptop);
    expect(desktop).toBeChecked(); expect(laptop).toBeChecked();
    await user.click(desktop);
    expect(desktop).not.toBeChecked(); expect(laptop).toBeChecked();
  });

  it('asks for the responsible team (Civil or MEP) and submits the chosen team with the equipment', async () => {
    const user = userEvent.setup(); open();
    const group = screen.getByRole('radiogroup', { name: /responsible team/i });
    const civil = within(group).getByRole('radio', { name: /Civil Team/ }); const mep = within(group).getByRole('radio', { name: /MEP Team/ });
    await user.click(mep);
    expect(mep).toBeChecked(); expect(civil).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: /^Laptop\s?Portable/ }));
    await user.click(screen.getByRole('button', { name: /submit request/i }));
    await waitFor(() => expect(createRequest).toHaveBeenCalled());
    expect((createRequest.mock.calls[0] as unknown as [{ data: { team: string; items: string[] } }])[0].data).toMatchObject({ team: 'mep', items: ['laptop'] });
  });

  it('puts the M4 Contracting logo in the left corner and the MFour logo in the right corner, with their own proportions', () => {
    open();
    const header = screen.getByTestId('request-brand-header');
    const left = screen.getByTestId('request-logo-left'); const right = screen.getByTestId('request-logo-right');
    expect(header.firstElementChild).toBe(left);
    expect(header.lastElementChild).toBe(right);
    expect(left.getAttribute('alt')).toBe('M4 Contracting'); expect(left.getAttribute('src')).toBe('/branding/logo-m4.jpg');
    expect(right.getAttribute('alt')).toBe('MFour Building Contracting'); expect(right.getAttribute('src')).toBe('/branding/logo-mfour.jpg');
    for (const l of [left, right]) { expect(l.className).toContain('object-contain'); expect(l.getAttribute('width')).toBeTruthy(); }
  });

  it('offers the extra equipment: screen, portable hard disk, laptop screen extender, headphones and UPS', async () => {
    const user = userEvent.setup(); open();
    for (const name of [/Monitor \/ Screen/, /Portable Hard Disk/, /Laptop Screen Extender/, /Headphones/, /^UPS/]) expect(screen.getByRole('checkbox', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /^UPS/ }));
    expect(screen.getByRole('checkbox', { name: /^UPS/ })).toBeChecked();
  });

  it('lets a person upload their signature right inside the form when none is saved, and not when one is', async () => {
    getSig.mockResolvedValue(null);
    const { unmount } = open();
    expect(await screen.findByRole('button', { name: /upload signature/i })).toBeInTheDocument();
    unmount();
    getSig.mockResolvedValue({ dataUrl: 'data:image/png;base64,AAAA' });
    open();
    await waitFor(() => expect(screen.getByLabelText('Requested by')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /upload signature/i })).not.toBeInTheDocument();
  });
});
