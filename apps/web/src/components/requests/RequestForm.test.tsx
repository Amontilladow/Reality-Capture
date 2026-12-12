import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const createRequest = vi.fn(async () => ({ id: 'r1' }));
vi.mock('../../lib/requests.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/requests.api')>()),
  createRequest: (b: unknown) => (createRequest as unknown as (x: unknown) => unknown)(b),
  editRequest: vi.fn(),
  getEmployeeProfile: async () => ({ employeeNo: 'M-1' }),
  getSignature: async () => ({ dataUrl: 'data:image/png;base64,AAAA' }),
}));
vi.mock('../../lib/projects.api', () => ({ listProjects: async () => ({ data: [] }) }));

import { RequestForm } from './RequestForm';
import { useAuthStore } from '../../store/auth.store';
import type { RequestMeta, RequestType } from '../../lib/requests.api';

const meta = {
  types: [], leaveTypes: ['annual'], myRoles: [], itBundles: { new_joiner: { label: 'New joiner', items: ['email_id', 'sim_card'] } },
  teams: { civil: 'Civil Team', mep: 'MEP Team' },
  itItems: {
    email_id: { group: 'software', label: 'Request for Email ID' },
    desktop_pc: { group: 'hardware', label: 'Request for Desktop PC' },
    laptop: { group: 'hardware', label: 'Request for Laptop' },
    desktop_laptop: { group: 'hardware', label: 'Request for Desktop / Laptop', legacy: true },
    cabling: { group: 'hardware', label: 'Cabling work' },
  },
} as unknown as RequestMeta;
const itType = { id: 't', slug: 'it-service', name: 'IT Service Request', kind: 'it', formCode: null, brand: 'mfour', fields: [], chain: [], isActive: true } as RequestType;

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RequestForm type={itType} meta={meta} onClose={() => undefined} onCreated={() => undefined} />
  </QueryClientProvider>,
);
const login = (firstName: string, lastName: string) => useAuthStore.setState({ user: { id: 'u1', email: 'a@x.co', companyId: 'c', companyRole: 'project_manager', firstName, lastName, pendingApproval: false, onboardingCompleted: true } as never, accessToken: 't', isHydrated: true });

beforeEach(() => { createRequest.mockClear(); login('Rita', 'Naser'); });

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
    const desktop = screen.getByRole('checkbox', { name: /Desktop PC/ }); const laptop = screen.getByRole('checkbox', { name: /^Laptop/ });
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
    await user.click(screen.getByRole('checkbox', { name: /^Laptop/ }));
    await user.click(screen.getByRole('button', { name: /submit request/i }));
    await waitFor(() => expect(createRequest).toHaveBeenCalled());
    expect((createRequest.mock.calls[0] as unknown as [{ data: { team: string; items: string[] } }])[0].data).toMatchObject({ team: 'mep', items: ['laptop'] });
  });

  it('puts the platform mark on the left and both company logos together on the right, with their own proportions', () => {
    open();
    const header = screen.getByTestId('request-brand-header');
    const logos = within(screen.getByTestId('request-brand-logos')).getAllByRole('img');
    expect(logos.map((i) => i.getAttribute('alt'))).toEqual(['M4 Contracting', 'MFour Building Contracting']);
    expect(logos.map((i) => i.getAttribute('src'))).toEqual(['/branding/logo-m4.jpg', '/branding/logo-mfour.jpg']);
    for (const l of logos) { expect(l.className).toContain('object-contain'); expect(l.getAttribute('width')).toBeTruthy(); }
    expect(header.firstElementChild).toContainElement(within(header).getByAltText('Reality Capture'));
    expect(header.lastElementChild).toBe(screen.getByTestId('request-brand-logos'));
  });
});
