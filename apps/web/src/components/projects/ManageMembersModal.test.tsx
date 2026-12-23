import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Directive 9: the project designation an admin sets on the team screen must be what the screen shows afterwards,
// next to (never in place of) the person's company title, and an invitation must carry the intended organization.
let slots: { userId: string; slot: string }[] = [];
const addOrganizationMember = vi.fn(async (_p: string, slot: string, userId: string) => { slots = [{ userId, slot }]; return { slot, userId }; });
const cancelInvitation = vi.fn(async () => undefined);
const adminResetPassword = vi.fn();
const bulkAddMembers = vi.fn(async () => ({ added: 2, alreadyMembers: 0, organizationSlot: 'main_contractor' }));
const bulkSetOrganization = vi.fn(async () => ({ updated: 1, slot: 'client' }));
const inviteToProject = vi.fn(async () => ({ id: 'u2', email: 'new@x.co', invitationToken: 'tok', userId: 'u2', organizationSlot: 'main_contractor' as const }));

vi.mock('../../lib/api/projects.api', () => ({
  getMembers: async () => [{ id: 'm1', userId: 'u1', role: 'viewer', firstName: 'Ali', lastName: 'Rateb', email: 'ali@x.co' }],
  addMember: vi.fn(), removeMember: vi.fn(),
  bulkAddMembers: (p: string, b: unknown) => (bulkAddMembers as unknown as (...x: unknown[]) => unknown)(p, b),
  bulkSetOrganization: (p: string, b: unknown) => (bulkSetOrganization as unknown as (...x: unknown[]) => unknown)(p, b),
  getPermissionGrants: async () => [], grantPermission: vi.fn(), revokePermission: vi.fn(),
  getOrganizations: async () => [], upsertOrganization: vi.fn(), uploadOrganizationLogo: vi.fn(),
  getOrganizationMembers: async () => slots,
  addOrganizationMember: (p: string, s: string, u: string) => addOrganizationMember(p, s, u),
  removeOrganizationMember: vi.fn(),
  inviteToProject: (...a: unknown[]) => (inviteToProject as unknown as (...x: unknown[]) => unknown)(...a),
}));
vi.mock('../../lib/api/users.api', () => ({
  listUsers: async () => ({ data: [
    { id: 'u1', email: 'ali@x.co', firstName: 'Ali', lastName: 'Rateb', companyRole: 'client_representative' },
    { id: 'u3', email: 'sara@x.co', firstName: 'Sara', lastName: 'Kamel', companyRole: 'bim_coordinator' },
    { id: 'u4', email: 'omar@x.co', firstName: 'Omar', lastName: 'Haddad', companyRole: 'civil_engineer' },
    { id: 'u9', email: 'pending@x.co', firstName: '', lastName: '', companyRole: 'client_representative' }, // invited, never accepted
  ] }),
  approveUserRole: vi.fn(), deactivateUser: vi.fn(),
  adminResetPassword: (id: string) => (adminResetPassword as unknown as (x: string) => unknown)(id),
  cancelInvitation: (id: string) => (cancelInvitation as unknown as (x: string) => unknown)(id),
}));
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'error' }));
vi.mock('./SignupLinkSection', () => ({ SignupLinkSection: () => null }));
vi.mock('./ProjectJoinLinkSection', () => ({ ProjectJoinLinkSection: () => null }));
vi.mock('./ProjectJoinRequestsSection', () => ({ ProjectJoinRequestsSection: () => null }));

import { ManageMembersModal } from './ManageMembersModal';
import { useAuthStore } from '../../store/auth.store';

const renderModal = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ManageMembersModal open onClose={() => undefined} projectId="p1" />
  </QueryClientProvider>,
);

beforeEach(() => {
  bulkAddMembers.mockClear(); bulkSetOrganization.mockClear();
  slots = []; cancelInvitation.mockClear(); addOrganizationMember.mockClear(); inviteToProject.mockClear();
  useAuthStore.setState({ user: { id: 'admin', email: 'a@x.co', companyId: 'c', companyRole: 'super_admin', firstName: 'A', lastName: 'B', pendingApproval: false, onboardingCompleted: true } as never, accessToken: 't', isHydrated: true });
});

describe('Project team: organization designation', () => {
  it('after the organization is saved, the member row shows it as a designation on this project and keeps the company title', async () => {
    const user = userEvent.setup();
    renderModal();
    const row = (await screen.findAllByText('Ali Rateb'))[0].closest('[class*="border-b"]') as HTMLElement; // the Current members row
    // The position is shown in the row's own position picker (it renders the title more than once).
    expect(within(row).getAllByText('Client Representative').length).toBeGreaterThan(0);
    expect(within(row).queryByTestId('org-designation-u1')).toBeNull();

    await user.click(await within(row).findByRole('combobox', { name: 'Organization slot' }));
    await user.click(await screen.findByRole('option', { name: 'Main Contractor' }));

    await waitFor(() => expect(addOrganizationMember).toHaveBeenCalledWith('p1', 'main_contractor', 'u1'));
    await waitFor(() => expect(screen.getByTestId('org-designation-u1').textContent).toContain('Main Contractor on this project'));
    expect(within(row).getAllByText('Client Representative').length).toBeGreaterThan(0); // company title untouched
  });

  it('an invitation sends the intended organization, and says it does not change the company role', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(await screen.findByText('+ Or invite one person by email'));
    await user.type(screen.getByPlaceholderText('their.email@company.com'), 'new@x.co');
    expect(screen.getByText(/does not change their company role/i)).toBeTruthy();
    await user.click(screen.getByRole('combobox', { name: 'Invitee organization' }));
    await user.click(await screen.findByRole('option', { name: 'Main Contractor' }));
    await user.click(screen.getByRole('button', { name: /send invite/i }));
    await waitFor(() => expect(inviteToProject).toHaveBeenCalledWith('p1', expect.objectContaining({ email: 'new@x.co', organizationSlot: 'main_contractor', companyRole: expect.any(String) })));
  });

  it('says the invitation was emailed when it was, and shows the copy link only when it was not', async () => {
    const user = userEvent.setup();
    (inviteToProject as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce({ id: 'u2', email: 'new@x.co', invitationSent: true, userId: 'u2', organizationSlot: null });
    renderModal();
    await user.click(await screen.findByText('+ Or invite one person by email'));
    await user.type(screen.getByPlaceholderText('their.email@company.com'), 'new@x.co');
    await user.click(screen.getByRole('button', { name: /send invite/i }));
    expect(await screen.findByText(/invitation emailed to new@x\.co/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
  });

  it('falls back to a link to copy when the email could not be sent', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(await screen.findByText('+ Or invite one person by email'));
    await user.type(screen.getByPlaceholderText('their.email@company.com'), 'new@x.co');
    await user.click(screen.getByRole('button', { name: /send invite/i }));
    expect(await screen.findByText(/the email could not be sent/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  it('an invitee who never accepted can be cancelled from the Company members list; an active account keeps Deactivate', async () => {
    const user = userEvent.setup();
    renderModal();
    const cancel = await screen.findByTestId('cancel-invitation-u9');
    expect(screen.queryByTestId('cancel-invitation-u1')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Deactivate' }).length).toBe(3);   // the three accepted accounts (Ali, Sara, Omar), never the pending invitee
    await user.click(cancel);
    await waitFor(() => expect(cancelInvitation).toHaveBeenCalledWith('u9'));
  });

  it('only a super admin sees Remove, Cancel invitation and Deactivate', async () => {
    useAuthStore.setState({ user: { ...useAuthStore.getState().user!, companyRole: 'engineering_manager' } });
    renderModal();
    await screen.findAllByText('Ali Rateb');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByTestId('cancel-invitation-u9')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).toBeNull();
  });

  it('Send sign-in link shows the link and tells the admin whether the email was accepted or could not be sent', async () => {
    const user = userEvent.setup();
    adminResetPassword.mockResolvedValueOnce({ resetLink: 'https://m4os.com/reset-password?token=t1', expiresAt: '2026-12-14T07:00:00.000Z', emailStatus: 'failed' });
    renderModal();
    const buttons = await screen.findAllByRole('button', { name: 'Send sign-in link' });
    await user.click(buttons[0]); // company members list order: Ali (u1) first
    await waitFor(() => expect(adminResetPassword).toHaveBeenCalledWith('u1'));
    expect((await screen.findByTestId('reset-email-status-u1')).textContent).toMatch(/could not be sent/i);
    expect((screen.getByDisplayValue('https://m4os.com/reset-password?token=t1') as HTMLInputElement).readOnly).toBe(true);
  });
});

describe('Project team: several people at once', () => {
  it('ticks two people, picks the organization once, and adds both in a single request', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(await screen.findByRole('checkbox', { name: /Sara Kamel/ }));
    await user.click(screen.getByRole('checkbox', { name: /Omar Haddad/ }));
    await user.click(screen.getByRole('combobox', { name: 'Organization for everyone added' }));
    await user.click(await screen.findByRole('option', { name: 'Main Contractor' }));
    await user.click(screen.getByRole('button', { name: 'Add 2 people to project' }));
    await waitFor(() => expect(bulkAddMembers).toHaveBeenCalledTimes(1));
    expect(bulkAddMembers).toHaveBeenCalledWith('p1', { userIds: ['u3', 'u4'], organizationSlot: 'main_contractor' });
  });

  it('the search narrows the list, and Select all shown ticks only what is shown', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(await screen.findByRole('searchbox', { name: 'Search people' }), 'omar');
    expect(screen.queryByRole('checkbox', { name: /Sara Kamel/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Select all shown' }));
    await user.click(screen.getByRole('button', { name: 'Add to project' }));
    await waitFor(() => expect(bulkAddMembers).toHaveBeenCalledWith('p1', { userIds: ['u4'] }));
  });

  it('sets the organization of the ticked current members in one request', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(await screen.findByRole('checkbox', { name: 'Select Ali Rateb' }));
    await user.click(screen.getByRole('combobox', { name: 'Organization for selected members' }));
    await user.click(await screen.findByRole('option', { name: 'Client' }));
    await user.click(screen.getByRole('button', { name: 'Apply organization' }));
    await waitFor(() => expect(bulkSetOrganization).toHaveBeenCalledWith('p1', { userIds: ['u1'], slot: 'client' }));
  });
});
