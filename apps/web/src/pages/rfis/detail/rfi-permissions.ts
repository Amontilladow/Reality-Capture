import { hasFullAccessByRole, isDraftingRole, RFI_CLARIFICATION_SOURCE_STATUSES, RFI_RESPOND_SOURCE_STATUSES, RFI_REVIEW_SOURCE_STATUSES, RFI_TERMINAL_STATUSES } from '@engineeringos/types';
// Client-side permission gating for the RFI detail page (UX only). The
// backend's @RequireProjectPermission + canManageRfiReview() (rfis.service.ts)
// are the real enforcement and 403 on a mistaken client-side allow; this only
// decides which controls are worth showing.

// Status sets shared with rfis.service.ts (packages/types); the backend
// enforces the real state machine and 400s on an illegal transition either way.

export interface RfiPermissionInput {
  rfi: { status: string; createdBy?: string | null };
  user: { id: string; companyRole?: string } | null | undefined;
  members: ReadonlyArray<{ userId: string; role?: string | null }>;
  grants: ReadonlyArray<{ userId: string; permission: string }>;
}

export interface RfiPermissions {
  /** RFI-only access (SubcontractorRfiAccessGuard): email compose/history would 403. */
  isSubcontractor: boolean;
  canManageRfis: boolean;
  canDeleteRfi: boolean;
  canManageOrganizations: boolean;
  canEditQuery: boolean;
  canSubmit: boolean;
  canRequestClarification: boolean;
  canRespond: boolean;
  canClose: boolean;
  canSubmitForReview: boolean;
  canDecideReview: boolean;
  canManageExternalAccess: boolean;
}

export function rfiPermissions({ rfi, user, members, grants }: RfiPermissionInput): RfiPermissions {
  const isSuperAdmin = user?.companyRole === 'super_admin';
  const myRole = members.find((m) => m.userId === user?.id)?.role;
  const isProjectLead = myRole === 'project_lead';
  const hasGrant = (permission: string) => grants.some((g) => g.userId === user?.id && g.permission === permission);

  // Mirrors the server's bypass set: super_admin, project_lead, a full-access role, or a 'manage_rfis' grant.
  const canManageRfis = isSuperAdmin || isProjectLead || (hasFullAccessByRole(user?.companyRole) && !isDraftingRole(user?.companyRole)) || hasGrant('manage_rfis');
  const isCreator = Boolean(user) && rfi.createdBy === user?.id;
  // The record (query, cost/time impact) stays editable by its creator or a
  // manage_rfis holder at any status, not just up to submission.
  const canEditQuery = isCreator || canManageRfis;

  return {
    isSubcontractor: myRole === 'subcontractor',
    canManageRfis,
    // Delete is gated server-side on 'manage_project_records', which by
    // default only super_admin and project_lead hold.
    canDeleteRfi: isSuperAdmin || isProjectLead,
    // ManageMembersModal needs manage_team; the inline logo shortcut also
    // admits whoever already runs the RFI (manage_rfis).
    canManageOrganizations: isSuperAdmin || isProjectLead || hasGrant('manage_team') || canManageRfis,
    canEditQuery,
    canSubmit: rfi.status === 'draft' && canEditQuery,
    canRequestClarification: canManageRfis && RFI_CLARIFICATION_SOURCE_STATUSES.has(rfi.status),
    canRespond: canManageRfis && RFI_RESPOND_SOURCE_STATUSES.has(rfi.status),
    canClose: canManageRfis && !RFI_TERMINAL_STATUSES.has(rfi.status),
    // No canReopen: a closed RFI is final and can never be reopened (the
    // owner's rule); the API refuses it with 409.
    canSubmitForReview: canManageRfis && RFI_REVIEW_SOURCE_STATUSES.has(rfi.status),
    canDecideReview: canManageRfis && rfi.status === 'under_review',
    // Generating a link that can answer or close this RFI is as sensitive as doing so.
    canManageExternalAccess: canManageRfis,
  };
}
