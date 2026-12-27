import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SELF_REQUESTABLE_COMPANY_ROLES, COMPANY_ROLE_WEIGHT, type ProjectRole, type CompanyRole, type ProjectPermission,
  type ProjectOrganizationSlot, getOrgCategory,
} from '@engineeringos/types';
import {
  getMembers, addMember, removeMember, getPermissionGrants, grantPermission, revokePermission, getOrganizations,
  getOrganizationMembers, addOrganizationMember, removeOrganizationMember, inviteToProject, bulkAddMembers,
  bulkSetOrganization, type ProjectOrganizationMember,
} from '../../lib/api/projects.api';
import {
  listUsers, approveUserRole, deactivateUser, cancelInvitation, adminResetPassword, type AdminResetPasswordResult,
} from '../../lib/api/users.api';
import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';
import { useAuthStore } from '../../store/auth.store';
import { projectKeys } from '../../lib/query-keys';

// The Project team dialog's state, reads and writes, and the figures its
// sections share. ManageMembersModal calls this once (so nothing resets
// while the dialog is closed and reopened) and hands it to each section.
export function useManageMembers(projectId: string, open: boolean) {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  // People ticked in the add list (several at once), the search box over it, and the organization they all join.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [addSlot, setAddSlot] = useState<ProjectOrganizationSlot | ''>('');
  // Current members ticked for a bulk organization change.
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [bulkSlot, setBulkSlot] = useState<ProjectOrganizationSlot | ''>('');
  // Access on a project follows the person's company title; the only
  // per-project choice is whether they lead it (full authority on it).
  const [makeLead, setMakeLead] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteSlot, setInviteSlot] = useState<ProjectOrganizationSlot | ''>('');
  const [invitePosition, setInvitePosition] = useState<CompanyRole | ''>('');
  const [overrideRole, setOverrideRole] = useState<Record<string, CompanyRole>>({});

  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => getMembers(projectId),
    enabled: open,
  });

  // Company-wide user directory, not just this project; addMember() picks
  // from users who aren't members of this specific project yet.
  const usersQuery = useQuery({
    queryKey: ['companyUsers'],
    queryFn: () => listUsers(),
    enabled: open,
  });

  const memberIds = new Set((membersQuery.data ?? []).map((m) => m.userId));
  const addableUsers = (usersQuery.data?.data ?? []).filter((u) => !memberIds.has(u.id));
  const companyTitleOf = (userId: string) => {
    const role = (usersQuery.data?.data ?? []).find((u) => u.id === userId)?.companyRole as CompanyRole | undefined;
    return role ? COMPANY_ROLE_LABELS[role] : '';
  };
  const shownUsers = addableUsers.filter((u) => {
    const q = search.trim().toLowerCase();
    return !q || [u.firstName, u.lastName, u.email, COMPANY_ROLE_LABELS[u.companyRole as CompanyRole]].filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const pickedUsers = addableUsers.filter((u) => picked.has(u.id));
  // Mirrors ProjectsService.addMember(): subcontractor titles always join as 'subcontractor'.
  const pickedHasSubcontractor = pickedUsers.some((u) => getOrgCategory(u.companyRole as CompanyRole) === 'subcontractor');
  const pickedAllSubcontractors = pickedUsers.length > 0 && pickedUsers.every((u) => getOrgCategory(u.companyRole as CompanyRole) === 'subcontractor');

  const addMutation = useMutation({
    mutationFn: (vars: { userId: string; role: ProjectRole }) => addMember(projectId, vars),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) }),
  });

  // Several people, one action: membership and organization are written together on the server.
  const bulkAddMutation = useMutation({
    mutationFn: () => bulkAddMembers(projectId, {
      userIds: [...picked],
      ...(makeLead && !pickedAllSubcontractors ? { role: 'project_lead' as const } : {}),
      ...(addSlot ? { organizationSlot: addSlot } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.organizationMembers(projectId) });
      setPicked(new Set());
      setMakeLead(false);
      setSearch('');
    },
  });

  const bulkOrgMutation = useMutation({
    mutationFn: () => bulkSetOrganization(projectId, { userIds: [...ticked], slot: bulkSlot || null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.organizationMembers(projectId) });
      setTicked(new Set());
      setBulkSlot('');
    },
  });

  const removeMutation = useMutation({
    mutationFn: (userId: string) => removeMember(projectId, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
      // The organization designation is removed with the membership on the server; refresh it too.
      queryClient.invalidateQueries({ queryKey: projectKeys.organizationMembers(projectId) });
    },
  });

  const inviteMutation = useMutation({
    mutationFn: (vars: { email: string; organizationSlot?: ProjectOrganizationSlot; companyRole?: CompanyRole }) => inviteToProject(projectId, vars),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['companyUsers'] });
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.organizationMembers(projectId) });
    },
  });

  const inviteLink = inviteMutation.data?.invitationToken
    ? `${window.location.origin}/accept-invitation?token=${inviteMutation.data.invitationToken}`
    : null;

  // Positions this person may assign: never more senior than their own role (the server enforces the same cap).
  const invitableRoles = SELF_REQUESTABLE_COMPANY_ROLES.filter((r) => COMPANY_ROLE_WEIGHT[r] <= COMPANY_ROLE_WEIGHT[currentUser?.companyRole ?? 'client_representative']);

  const pendingUsers = (usersQuery.data?.data ?? []).filter((u) => u.requestedCompanyRole);

  const approveMutation = useMutation({
    mutationFn: (vars: { userId: string; companyRole: CompanyRole }) => approveUserRole(vars.userId, vars.companyRole),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['companyUsers'] }),
  });

  const cancelInvitationMutation = useMutation({
    mutationFn: (userId: string) => cancelInvitation(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['companyUsers'] });
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.organizationMembers(projectId) });
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: (userId: string) => deactivateUser(userId),
    onSuccess: (_data, userId) => {
      queryClient.invalidateQueries({ queryKey: ['companyUsers'] });
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
      setPicked((prev) => { const next = new Set(prev); next.delete(userId); return next; });
    },
  });

  // Admin-assisted password reset (fallback for when email isn't practical;
  // site-based engineers/draftsmen). Keyed per-user since several rows
  // could each generate their own link independently.
  const [resetLinks, setResetLinks] = useState<Record<string, AdminResetPasswordResult>>({});
  const resetPasswordMutation = useMutation({
    mutationFn: (userId: string) => adminResetPassword(userId),
    onSuccess: (result, userId) => setResetLinks((prev) => ({ ...prev, [userId]: result })),
  });
  // Gated the same as the server (company_admin or above): purely a UX
  // nicety to hide a doomed button; the 403 is the real enforcement.
  const canResetPasswords = currentUser?.companyRole === 'company_admin' || currentUser?.companyRole === 'super_admin';

  // Same underlying PATCH /users/:id as approveMutation; separate mutation
  // instance so its pending/error state doesn't collide with the Approve
  // button, even though they share the overrideRole picker state below.
  const changeRoleMutation = useMutation({
    mutationFn: (vars: { userId: string; companyRole: CompanyRole }) => approveUserRole(vars.userId, vars.companyRole),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['companyUsers'] });
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
    },
  });

  // Only company_admin accounts are ever grant targets; super_admin already
  // has every permission everywhere, and every other role gets project-level
  // authority through project_members.role instead, never through a grant.
  const companyAdmins = (usersQuery.data?.data ?? []).filter((u) => u.companyRole === 'company_admin');

  const permissionGrantsQuery = useQuery({
    queryKey: projectKeys.permissionGrants(projectId),
    queryFn: () => getPermissionGrants(projectId),
    enabled: open,
  });

  const grantedSet = new Set(
    (permissionGrantsQuery.data ?? []).map((g) => `${g.userId}:${g.permission}`),
  );

  const grantMutation = useMutation({
    mutationFn: (vars: { userId: string; permission: ProjectPermission }) => grantPermission(projectId, vars),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.permissionGrants(projectId) }),
  });

  const revokeMutation = useMutation({
    mutationFn: (vars: { userId: string; permission: ProjectPermission }) => revokePermission(projectId, vars.userId, vars.permission),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.permissionGrants(projectId) }),
  });

  // ── Project organizations (Phase 4) ─────────────────────────────────────
  // Client-side-only optimistic gate; mirrors the same bypass set
  // ProjectPermissionGuard enforces server-side for 'manage_team'
  // (super_admin, this project's own project_lead, or an explicit grant).
  // Purely a UX nicety: hides the edit controls (and skips firing a doomed
  // request) for someone who can't use them; the backend is the real
  // enforcement and 403s regardless of what this computes.
  const myMembership = (membersQuery.data ?? []).find((m) => m.userId === currentUser?.id);
  const isProjectLead = myMembership?.role === 'project_lead';
  const isSuperAdmin = currentUser?.companyRole === 'super_admin';
  const hasManageTeamGrant = (permissionGrantsQuery.data ?? []).some(
    (g) => g.userId === currentUser?.id && g.permission === 'manage_team',
  );
  const canManageOrganizations = isSuperAdmin || isProjectLead || hasManageTeamGrant;

  const organizationsQuery = useQuery({
    queryKey: projectKeys.organizations(projectId),
    queryFn: () => getOrganizations(projectId),
    enabled: open && canManageOrganizations,
  });
  const organizationsBySlot = new Map((organizationsQuery.data ?? []).map((o) => [o.slot, o]));

  // Which organization slot (if any) each project member personally belongs
  // to (RBAC Phase 4): distinct from the 5 slots' own branding/contact
  // rows above. Same manage_team gate as those, since assigning membership
  // is the same kind of project-team administration.
  const organizationMembersQuery = useQuery({
    queryKey: projectKeys.organizationMembers(projectId),
    queryFn: () => getOrganizationMembers(projectId),
    enabled: open && canManageOrganizations,
  });
  const orgSlotByUserId = new Map((organizationMembersQuery.data ?? []).map((m) => [m.userId, m.slot]));

  const setOrgSlotMutation = useMutation<ProjectOrganizationMember | { message: string }, Error, { userId: string; slot: ProjectOrganizationSlot | '' }>({
    mutationFn: (vars) =>
      vars.slot
        ? addOrganizationMember(projectId, vars.slot, vars.userId)
        : removeOrganizationMember(projectId, vars.userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.organizationMembers(projectId) }),
  });

  return {
    currentUser, picked, setPicked, search, setSearch, addSlot, setAddSlot, ticked, setTicked, bulkSlot, setBulkSlot,
    makeLead, setMakeLead, showInvite, setShowInvite, inviteEmail, setInviteEmail, inviteSlot, setInviteSlot,
    invitePosition, setInvitePosition, overrideRole, setOverrideRole, membersQuery, usersQuery, memberIds, addableUsers,
    companyTitleOf, shownUsers, pickedUsers, pickedHasSubcontractor, pickedAllSubcontractors, addMutation,
    bulkAddMutation, bulkOrgMutation, removeMutation, inviteMutation, inviteLink, invitableRoles, pendingUsers,
    approveMutation, cancelInvitationMutation, deactivateMutation, resetLinks, setResetLinks, resetPasswordMutation,
    canResetPasswords, changeRoleMutation, companyAdmins, permissionGrantsQuery, grantedSet, grantMutation,
    revokeMutation, myMembership, isProjectLead, isSuperAdmin, hasManageTeamGrant, canManageOrganizations,
    organizationsQuery, organizationsBySlot, organizationMembersQuery, orgSlotByUserId, setOrgSlotMutation,
  };
}

export type ManageMembers = ReturnType<typeof useManageMembers>;
