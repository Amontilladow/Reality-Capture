import { describe, it, expect } from 'vitest';
import { rfiPermissions, type RfiPermissionInput } from './rfi-permissions';

const user = { id: 'u1', companyRole: 'project_engineer' };
const perms = (over: Partial<RfiPermissionInput> & { status?: string } = {}) => rfiPermissions({
  rfi: { status: over.status ?? 'submitted', createdBy: 'someone-else', ...over.rfi },
  user: over.user === undefined ? user : over.user,
  members: over.members ?? [],
  grants: over.grants ?? [],
});

describe('rfiPermissions', () => {
  it('lets an engineer run the RFI without a grant, but not delete it (owner, 30 Dec 2026)', () => {
    const p = perms({ user: { id: 'u1', companyRole: 'civil_engineer' } });
    expect(p).toMatchObject({ canManageRfis: true, canDeleteRfi: false });
  });

  it('gives a plain member no workflow controls', () => {
    const p = perms();
    expect(p).toMatchObject({
      canManageRfis: false, canEditQuery: false, canRespond: false, canClose: false, canDeleteRfi: false, canManageExternalAccess: false,
    });
  });

  it('lets the creator edit and submit their own draft, but not respond to it', () => {
    const p = perms({ status: 'draft', rfi: { status: 'draft', createdBy: 'u1' } });
    expect(p.canEditQuery).toBe(true);
    expect(p.canSubmit).toBe(true);
    expect(p.canRespond).toBe(false);
  });

  it('treats a manage_rfis grant like a project lead for the workflow, but not for delete', () => {
    const p = perms({ grants: [{ userId: 'u1', permission: 'manage_rfis' }] });
    expect(p).toMatchObject({ canManageRfis: true, canRespond: true, canRequestClarification: true, canClose: true });
    expect(p.canDeleteRfi).toBe(false);
    expect(p.canManageOrganizations).toBe(true);
  });

  it('ignores grants and memberships held by other users', () => {
    const p = perms({ grants: [{ userId: 'u2', permission: 'manage_rfis' }], members: [{ userId: 'u2', role: 'project_lead' }] });
    expect(p.canManageRfis).toBe(false);
  });

  it('lets a project lead or super admin delete', () => {
    expect(perms({ members: [{ userId: 'u1', role: 'project_lead' }] }).canDeleteRfi).toBe(true);
    expect(perms({ user: { id: 'u1', companyRole: 'super_admin' } }).canDeleteRfi).toBe(true);
  });

  it('follows the status machine for a manager', () => {
    const lead = { members: [{ userId: 'u1', role: 'project_lead' }] };
    expect(perms({ ...lead, rfi: { status: 'responded' } })).toMatchObject({ canSubmitForReview: true, canRespond: false, canClose: true });
    expect(perms({ ...lead, rfi: { status: 'under_review' } })).toMatchObject({ canDecideReview: true, canRespond: true });
    expect(perms({ ...lead, rfi: { status: 'closed' } })).toMatchObject({ canClose: false, canRespond: false, canSubmitForReview: false, canDecideReview: false, canRequestClarification: false });
    expect(perms({ ...lead, rfi: { status: 'void' } })).toMatchObject({ canClose: false });
  });

  it('offers no way to reopen a closed RFI, even to a super admin', () => {
    const p = perms({ user: { id: 'u1', companyRole: 'super_admin' }, rfi: { status: 'closed' } });
    expect(p).not.toHaveProperty('canReopen');
    expect(p.canClose).toBe(false);
  });

  it('flags a subcontractor member so email controls stay hidden', () => {
    expect(perms({ members: [{ userId: 'u1', role: 'subcontractor' }] }).isSubcontractor).toBe(true);
  });

  it('does not treat a missing user as the creator of an RFI without one', () => {
    expect(perms({ user: null, rfi: { status: 'draft', createdBy: undefined } }).canEditQuery).toBe(false);
  });
});
