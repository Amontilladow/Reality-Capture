import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ASSIGNABLE_COMPANY_ROLES, SELF_REQUESTABLE_COMPANY_ROLES, COMPANY_ROLE_WEIGHT, PROJECT_PERMISSIONS, PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS,
  type ProjectRole, type CompanyRole, type ProjectPermission, type ProjectOrganizationSlot, getOrgCategory,
} from '@engineeringos/types';
import { Modal } from '../ui/Modal';
import { EmailLink } from '../ui/EmailLink';
import {
  getMembers, addMember, removeMember, getPermissionGrants, grantPermission, revokePermission,
  getOrganizations, upsertOrganization, uploadOrganizationLogo, type ProjectOrganization,
  getOrganizationMembers, addOrganizationMember, removeOrganizationMember, inviteToProject, bulkAddMembers, bulkSetOrganization, type ProjectOrganizationMember,
} from '../../lib/api/projects.api';
import { listUsers, approveUserRole, deactivateUser, cancelInvitation, adminResetPassword, type AdminResetPasswordResult } from '../../lib/api/users.api';
import { apiErrorMessage } from '../../lib/api/client';
import { COMPANY_ROLE_LABELS, PROJECT_PERMISSION_LABELS } from '../../lib/constants/issue-constants';
import { useAuthStore } from '../../store/auth.store';
import { Listbox } from '../ui/Listbox';
import { CategoryRolePicker } from '../ui/CategoryRolePicker';
import { SignupLinkSection } from './SignupLinkSection';
import { ProjectJoinLinkSection } from './ProjectJoinLinkSection';
import { ProjectJoinRequestsSection } from './ProjectJoinRequestsSection';
import { projectKeys } from '../../lib/query-keys';

export function ManageMembersModal({
  open,
  onClose,
  projectId,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
}) {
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
    queryKey: ['permissionGrants', projectId],
    queryFn: () => getPermissionGrants(projectId),
    enabled: open,
  });

  const grantedSet = new Set(
    (permissionGrantsQuery.data ?? []).map((g) => `${g.userId}:${g.permission}`),
  );

  const grantMutation = useMutation({
    mutationFn: (vars: { userId: string; permission: ProjectPermission }) => grantPermission(projectId, vars),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['permissionGrants', projectId] }),
  });

  const revokeMutation = useMutation({
    mutationFn: (vars: { userId: string; permission: ProjectPermission }) => revokePermission(projectId, vars.userId, vars.permission),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['permissionGrants', projectId] }),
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

  return (
    <Modal open={open} onClose={onClose} title="Project team" wide>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="field-label">Current members</div>
          {membersQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
          {membersQuery.data?.length === 0 && (
            <div className="text-sm text-ink-500">No one's been added to this project yet.</div>
          )}
          {removeMutation.isError && <p className="field-error">{apiErrorMessage(removeMutation.error)}</p>}
          {canManageOrganizations && (membersQuery.data ?? []).length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label="Select all members"
                  checked={(membersQuery.data ?? []).length > 0 && ticked.size === (membersQuery.data ?? []).length}
                  onChange={(e) => setTicked(e.target.checked ? new Set((membersQuery.data ?? []).map((m) => m.userId)) : new Set())}
                />
                Select all
              </label>
              {ticked.size > 0 && (
                <>
                  <span>{ticked.size} selected</span>
                  <Listbox aria-label="Organization for selected members" className="field-input !py-0 !w-auto text-xs" value={bulkSlot} onChange={(e) => setBulkSlot(e.target.value as ProjectOrganizationSlot | '')}>
                    <option value="">No organization</option>
                    {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                    ))}
                  </Listbox>
                  <button type="button" className="btn-secondary !py-2 !px-2" onClick={() => bulkOrgMutation.mutate()} disabled={bulkOrgMutation.isPending}>
                    {bulkOrgMutation.isPending ? 'Applying…' : 'Apply organization'}
                  </button>
                </>
              )}
            </div>
          )}
          {bulkOrgMutation.isError && <p className="field-error">{apiErrorMessage(bulkOrgMutation.error)}</p>}
          {(membersQuery.data ?? []).map((m) => (
            // The pickers on the right are wider than this dialog leaves room
            // for beside a name, so the row wraps them under the name instead
            // of squeezing the name to one letter per line (user test 19 Dec 2026).
            <div key={m.userId} className="flex flex-wrap items-start gap-2 text-sm py-2 border-b border-base-700/60 last:border-0">
              {canManageOrganizations && (
                <input
                  type="checkbox"
                  className="shrink-0"
                  aria-label={`Select ${[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}`}
                  checked={ticked.has(m.userId)}
                  onChange={(e) => setTicked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(m.userId); else next.delete(m.userId); return next; })}
                />
              )}
              <div className="min-w-[12rem] flex-1 basis-48">
                <div className="text-ink-100 break-words">{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</div>
                <div className="text-ink-500 text-xs">
                  {/* Managers edit the position in the picker on this row, so the text is only for people who cannot. */}
                  {!canManageOrganizations && companyTitleOf(m.userId) && <span title="Company-wide position">{companyTitleOf(m.userId)}</span>}
                  {orgSlotByUserId.get(m.userId) && (
                    <span className="ml-2 text-ink-100" data-testid={`org-designation-${m.userId}`}>
                      · {PROJECT_ORGANIZATION_SLOT_LABELS[orgSlotByUserId.get(m.userId) as ProjectOrganizationSlot]} on this project
                    </span>
                  )}
                  {m.role === 'project_lead' && <span className="ml-2 text-ink-100 font-medium">· Project Lead</span>}
                  {m.role === 'subcontractor' && <span className="ml-2">· Subcontractor</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
                {canManageOrganizations && (
                  <Listbox aria-label="Organization slot"
                    className="field-input !py-0 !w-auto text-xs"
                    value={orgSlotByUserId.get(m.userId) ?? ''}
                    onChange={(e) =>
                      setOrgSlotMutation.mutate({ userId: m.userId, slot: e.target.value as ProjectOrganizationSlot | '' })
                    }
                    disabled={setOrgSlotMutation.isPending}
                    title="This person's organization on this project (client/PMC/LDC/main contractor/subcontractor)"
                  >
                    <option value="">No organization</option>
                    {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                    ))}
                  </Listbox>
                )}
                {/* Position is company-wide: it is the same value as under Company members below, saved the same way
                    and capped by the same authority rules on the server. */}
                {canManageOrganizations && (() => {
                  const current = ((usersQuery.data?.data ?? []).find((u) => u.id === m.userId)?.companyRole ?? m.companyRole) as CompanyRole;
                  const pos = overrideRole[m.userId] ?? current;
                  return (
                    <>
                      <CategoryRolePicker variant="compact" roles={ASSIGNABLE_COMPANY_ROLES} value={pos} onChange={(r) => setOverrideRole((prev) => ({ ...prev, [m.userId]: r }))} />
                      {pos !== current && (
                        <button type="button" className="btn-primary !py-2 !px-2 shrink-0" onClick={() => changeRoleMutation.mutate({ userId: m.userId, companyRole: pos })} disabled={changeRoleMutation.isPending}>
                          Save position
                        </button>
                      )}
                    </>
                  );
                })()}
                {canManageOrganizations && m.role !== 'subcontractor' && (
                  <button
                    type="button"
                    onClick={() => addMutation.mutate({ userId: m.userId, role: m.role === 'project_lead' ? 'viewer' : 'project_lead' })}
                    className="text-xs text-blueprint hover:text-blueprint-hover"
                    disabled={addMutation.isPending}
                  >
                    {m.role === 'project_lead' ? 'Remove as Project Lead' : 'Make Project Lead'}
                  </button>
                )}
                {isSuperAdmin && (
                  <button
                    onClick={() => removeMutation.mutate(m.userId)}
                    className="text-xs text-danger hover:text-danger/80"
                    disabled={removeMutation.isPending}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}
          {setOrgSlotMutation.isError && <p className="field-error">{apiErrorMessage(setOrgSlotMutation.error)}</p>}
        </div>

        <div className="pt-2 border-t border-base-600 space-y-4">
          <div className="field-label">Add people from your company to this project</div>
          {usersQuery.isSuccess && addableUsers.length === 0 ? (
            <p className="text-xs text-ink-500">
              Everyone in your company is already on this project. To bring in someone new, use
              {isSuperAdmin ? ' your company’s sign-up link or ' : ' '}an invite below.
            </p>
          ) : (
            <div className="space-y-4">
              <div>
                <input type="search" className="field-input" aria-label="Search people" placeholder="Search by name, email or position…" value={search} onChange={(e) => setSearch(e.target.value)} />
                <div className="flex items-center justify-between mt-2 text-xs text-ink-500">
                  <span>{picked.size} selected</span>
                  <button
                    type="button"
                    className="text-blueprint hover:text-blueprint-hover"
                    onClick={() => setPicked((prev) => {
                      const next = new Set(prev);
                      const allShown = shownUsers.length > 0 && shownUsers.every((u) => next.has(u.id));
                      shownUsers.forEach((u) => (allShown ? next.delete(u.id) : next.add(u.id)));
                      return next;
                    })}
                  >
                    {shownUsers.length > 0 && shownUsers.every((u) => picked.has(u.id)) ? 'Clear shown' : 'Select all shown'}
                  </button>
                </div>
                <ul role="group" aria-label="People to add" className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-base-600 divide-y divide-base-700/60">
                  {shownUsers.length === 0 && <li className="px-4 py-2 text-sm text-ink-500">No one matches your search.</li>}
                  {shownUsers.map((u) => (
                    <li key={u.id}>
                      <label className="flex items-center gap-4 px-4 py-2 text-sm cursor-pointer hover:bg-ink-100/5">
                        <input
                          type="checkbox"
                          checked={picked.has(u.id)}
                          onChange={(e) => setPicked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(u.id); else next.delete(u.id); return next; })}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-ink-100 truncate">{[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}</span>
                          <span className="block text-xs text-ink-500 truncate">{COMPANY_ROLE_LABELS[u.companyRole as CompanyRole] ?? u.companyRole}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {canManageOrganizations && (
                  <label className="block">
                    <span className="text-xs text-ink-500 mb-2 block">Organization on this project (for everyone selected)</span>
                    <Listbox aria-label="Organization for everyone added" className="field-input" value={addSlot} onChange={(e) => setAddSlot(e.target.value as ProjectOrganizationSlot | '')}>
                      <option value="">No organization</option>
                      {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                        <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                      ))}
                    </Listbox>
                  </label>
                )}
                {!pickedAllSubcontractors && (
                  <label className="flex items-center gap-2 text-sm text-ink-300 sm:self-end sm:pb-2">
                    <input type="checkbox" checked={makeLead} onChange={(e) => setMakeLead(e.target.checked)} />
                    Make Project Lead (full authority on this project)
                  </label>
                )}
                {pickedHasSubcontractor && (
                  <p className="sm:col-span-2 text-xs text-ink-300">
                    Subcontractor staff only see their own company’s RFIs and close the NCRs and SORs addressed to
                    their company; your QA/QC confirms each closure. They always join as Subcontractor.
                  </p>
                )}
                <p className="sm:col-span-2 text-xs text-ink-500">
                  What they can do here follows their position, set once for the whole company. You can change a position
                  on the person’s own row above.
                </p>
              </div>
            </div>
          )}

          {bulkAddMutation.isError && <p className="field-error">{apiErrorMessage(bulkAddMutation.error)}</p>}

          {addableUsers.length > 0 && (
            <button
              onClick={() => bulkAddMutation.mutate()}
              className="btn-primary w-full"
              disabled={picked.size === 0 || bulkAddMutation.isPending}
            >
              {bulkAddMutation.isPending ? 'Adding…' : picked.size > 1 ? `Add ${picked.size} people to project` : 'Add to project'}
            </button>
          )}
        </div>

        {canManageOrganizations && (
          <div className="pt-4 border-t border-base-600">
            <div className="space-y-6">
              <ProjectJoinRequestsSection projectId={projectId} />
              <ProjectJoinLinkSection projectId={projectId} />
            </div>
          </div>
        )}

        {isSuperAdmin && (
          <div className="pt-4 border-t border-base-600">
            <SignupLinkSection />
          </div>
        )}

        <div className="pt-2 border-t border-base-600 space-y-4">
          {!showInvite ? (
            <button onClick={() => setShowInvite(true)} className="text-sm text-blueprint hover:text-blueprint-hover">
              + Or invite one person by email
            </button>
          ) : (
            <>
              <div className="field-label">Invite a new person</div>
              <p className="text-xs text-ink-500">
                You choose their position here. They see it when they accept and cannot change it.
                The invitation is emailed to them. If the email can't be sent, you'll get a link to copy and send them yourself.
              </p>
              <input
                type="email"
                className="field-input"
                placeholder="their.email@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
              <CategoryRolePicker
                roleLabel="Position"
                hint={isSuperAdmin ? 'Final: it takes effect when they accept.' : 'An administrator approves this before they get access.'}
                roles={invitableRoles}
                value={invitePosition || invitableRoles[0]}
                onChange={setInvitePosition}
              />
              {canManageOrganizations && (
                <div>
                  <div className="text-xs text-ink-500 mb-2">Organization on this project (optional)</div>
                  <Listbox aria-label="Invitee organization"
                    className="field-input"
                    value={inviteSlot}
                    onChange={(e) => setInviteSlot(e.target.value as ProjectOrganizationSlot | '')}
                  >
                    <option value="">No organization yet</option>
                    {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                    ))}
                  </Listbox>
                  <p className="text-xs text-ink-500 mt-2">
                    Recorded for this project only. It does not change their company role or what they are allowed to do.
                  </p>
                </div>
              )}

              {inviteMutation.isError && <p className="field-error">{apiErrorMessage(inviteMutation.error)}</p>}

              {inviteMutation.data?.invitationSent ? (
                <p className="text-xs text-ink-100">
                  Invitation emailed to {inviteMutation.data.email}. The link expires in 7 days.
                </p>
              ) : inviteLink ? (
                <div className="space-y-2">
                  <p className="text-xs text-ink-100">
                    Invite created for {inviteMutation.data?.email}, but the email could not be sent. Send them this link, which expires in 7 days:
                  </p>
                  <div className="flex gap-2">
                    <input readOnly className="field-input font-mono text-xs" value={inviteLink} onClick={(e) => e.currentTarget.select()} />
                    <button
                      onClick={() => navigator.clipboard.writeText(inviteLink)}
                      className="btn-secondary shrink-0"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => inviteMutation.mutate({ email: inviteEmail, companyRole: invitePosition || invitableRoles[0], ...(inviteSlot ? { organizationSlot: inviteSlot } : {}) })}
                  className="btn-primary w-full"
                  disabled={!inviteEmail || inviteMutation.isPending}
                >
                  {inviteMutation.isPending ? 'Sending invite…' : 'Send invite'}
                </button>
              )}
            </>
          )}
        </div>

        <div className="pt-2 border-t border-base-600 space-y-4">
          <div className="field-label">Pending approvals</div>
          <p className="text-xs text-ink-500">
            Company-wide, not specific to this project: anyone who’s accepted an invite but hasn't been approved yet.
          </p>
          {pendingUsers.length === 0 && (
            <p className="text-sm text-ink-500">No one's waiting on approval.</p>
          )}
          {pendingUsers.map((u) => {
            const role = overrideRole[u.id] ?? (u.requestedCompanyRole as CompanyRole);
            return (
              <div key={u.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 text-sm py-2 border-b border-base-700/60 last:border-0">
                <div>
                  <div className="text-ink-100">
                    {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}
                    {u.organizationName && <span className="text-ink-500 font-normal"> ({u.organizationName})</span>}
                  </div>
                  <div className="text-ink-500 text-xs">
                    requested: {COMPANY_ROLE_LABELS[u.requestedCompanyRole as CompanyRole] ?? u.requestedCompanyRole}
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
                  <CategoryRolePicker
                    variant="compact"
                    roles={SELF_REQUESTABLE_COMPANY_ROLES}
                    value={role}
                    onChange={(r) => setOverrideRole((prev) => ({ ...prev, [u.id]: r }))}
                  />
                  <button
                    onClick={() => approveMutation.mutate({ userId: u.id, companyRole: role })}
                    className="btn-primary !py-2 !px-2 shrink-0"
                    disabled={approveMutation.isPending}
                  >
                    Approve
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-base-600 space-y-4">
          <div className="field-label">Company members</div>
          <p className="text-xs text-ink-500">
            Deactivating someone revokes their access company-wide (not just this project) and frees their seat.
            Only a super admin can deactivate people, remove them from a project, or cancel an invitation that was never accepted.
          </p>
          {deactivateMutation.isError && <p className="field-error">{apiErrorMessage(deactivateMutation.error)}</p>}
          {cancelInvitationMutation.isError && <p className="field-error">{apiErrorMessage(cancelInvitationMutation.error)}</p>}
          {changeRoleMutation.isError && <p className="field-error">{apiErrorMessage(changeRoleMutation.error)}</p>}
          {resetPasswordMutation.isError && <p className="field-error">{apiErrorMessage(resetPasswordMutation.error)}</p>}
          {(usersQuery.data?.data ?? []).map((u) => {
            const isSelf = u.id === currentUser?.id;
            const role = overrideRole[u.id] ?? (u.companyRole as CompanyRole);
            const roleChanged = role !== u.companyRole;
            const resetResult = resetLinks[u.id];
            return (
              <div key={u.id} className="py-2 border-b border-base-700/60 last:border-0">
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-4 text-sm">
                  <div className="min-w-0">
                    <div className="text-ink-100">
                      {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}
                      {u.organizationName && <span className="text-ink-500 font-normal"> ({u.organizationName})</span>}
                    </div>
                    <div className="text-ink-500 text-xs">
                      <EmailLink email={u.email} className="text-ink-500 hover:text-blueprint-hover" />
                      {!u.firstName && !u.lastName && ' (invited, hasn’t accepted yet)'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
                    {/* Unlike the self-requested-role picker above, super_admin IS a
                          valid option here; this is an admin deliberately setting someone
                          else's role, and excluding it would make an existing super_admin's
                          own row silently misdisplay as company_admin, with a Save button
                          one click away from actually demoting them. */}
                    <CategoryRolePicker
                      variant="compact"
                      roles={ASSIGNABLE_COMPANY_ROLES}
                      value={role}
                      onChange={(r) => setOverrideRole((prev) => ({ ...prev, [u.id]: r }))}
                    />
                    {roleChanged && (
                      <button
                        onClick={() => changeRoleMutation.mutate({ userId: u.id, companyRole: role })}
                        className="btn-primary !py-2 !px-2 shrink-0"
                        disabled={changeRoleMutation.isPending}
                      >
                        Save
                      </button>
                    )}
                    {canResetPasswords && (
                      <button
                        onClick={() => resetPasswordMutation.mutate(u.id)}
                        className="text-xs text-blueprint hover:text-blueprint-hover shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                        disabled={resetPasswordMutation.isPending}
                        title="Email this person a password reset link and show the link here so you can send it yourself if the email is held back"
                      >
                        Send sign-in link
                      </button>
                    )}
                    {!isSuperAdmin ? null : !u.firstName && !u.lastName ? (
                      // Never accepted: the super admin can cancel the invitation (removes them from the company and every project).
                      <button
                        data-testid={`cancel-invitation-${u.id}`}
                        onClick={() => cancelInvitationMutation.mutate(u.id)}
                        className="text-xs text-danger hover:text-danger/80 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                        disabled={cancelInvitationMutation.isPending}
                      >
                        Cancel invitation
                      </button>
                    ) : (
                      <button
                        onClick={() => deactivateMutation.mutate(u.id)}
                        className="text-xs text-danger hover:text-danger/80 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                        disabled={deactivateMutation.isPending || isSelf}
                        title={isSelf ? "You can't deactivate your own account." : undefined}
                      >
                        Deactivate
                      </button>
                    )}
                  </div>
                </div>
                {resetResult && (
                  <div className="mt-2 space-y-2">
                    <p className="text-xs text-ink-100">
                      Reset link for {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}, expires {new Date(resetResult.expiresAt).toLocaleString()}:
                    </p>
                    <div className="flex gap-2">
                      <input readOnly className="field-input font-mono text-xs" value={resetResult.resetLink} onClick={(e) => e.currentTarget.select()} />
                      <button onClick={() => navigator.clipboard.writeText(resetResult.resetLink)} className="btn-secondary shrink-0 !py-2 ">
                        Copy
                      </button>
                    </div>
                    <p className="text-xs text-ink-500" data-testid={`reset-email-status-${u.id}`}>
                      {resetResult.emailStatus === 'sent'
                        ? 'An email with this link was accepted by the mail server. If they do not receive it, copy the link above and send it to them yourself (WhatsApp, in person).'
                        : 'The email could not be sent. Copy the link above and send it to them yourself (WhatsApp, email, in person).'}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-base-600 space-y-4">
          <div className="field-label">Project permissions</div>
          <p className="text-xs text-ink-500">
            A Company Admin has no authority on a project by default. Grant them specific permissions here,
            scoped to just this project. Only a Super Admin can grant or revoke these.
          </p>
          {(grantMutation.isError) && <p className="field-error">{apiErrorMessage(grantMutation.error)}</p>}
          {(revokeMutation.isError) && <p className="field-error">{apiErrorMessage(revokeMutation.error)}</p>}
          {companyAdmins.length === 0 && (
            <p className="text-sm text-ink-500">No Company Admin accounts to grant permissions to.</p>
          )}
          {companyAdmins.map((u) => (
            <div key={u.id} className="py-2 border-b border-base-700/60 last:border-0">
              <div className="text-ink-100 text-sm">{[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}</div>
              <div className="flex flex-wrap gap-2 mt-2">
                {PROJECT_PERMISSIONS.map((permission) => {
                  const granted = grantedSet.has(`${u.id}:${permission}`);
                  const pending = grantMutation.isPending || revokeMutation.isPending;
                  return (
                    <button
                      key={permission}
                      onClick={() =>
                        granted
                          ? revokeMutation.mutate({ userId: u.id, permission })
                          : grantMutation.mutate({ userId: u.id, permission })
                      }
                      disabled={pending}
                      className={
                        granted
                          ? 'text-xs px-2 py-2 rounded border border-blueprint bg-blueprint/20 text-blueprint disabled:opacity-40'
                          : 'text-xs px-2 py-2 rounded border border-base-600 text-ink-500 hover:text-ink-100 disabled:opacity-40'
                      }
                      title={granted ? `Click to revoke '${permission}'` : `Click to grant '${permission}'`}
                    >
                      {PROJECT_PERMISSION_LABELS[permission]}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="pt-2 border-t border-base-600 space-y-4">
          <div className="field-label">Project organizations</div>
          <p className="text-xs text-ink-500">
            Configure the 5 stakeholder slots shown on every RFI’s header and exported PDF: name, reference,
            contact, and logo. Requires the 'Manage team' permission on this project.
          </p>
          {!canManageOrganizations && (
            <p className="text-sm text-ink-500">You don't have permission to view or edit this project's organizations.</p>
          )}
          {canManageOrganizations && organizationsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
          {canManageOrganizations && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6">
              {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                <OrganizationRow
                  key={slot}
                  projectId={projectId}
                  slot={slot}
                  org={organizationsBySlot.get(slot)}
                  canEdit={canManageOrganizations}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

// One row per stakeholder slot. Edits are buffered locally and committed
// with an explicit "Save" button (shown only once a field actually differs
// from the server value): same "dirty -> Save button appears" pattern
// this file already uses for the company-role picker above, rather than
// autosaving on blur. The logo, however, uploads immediately on file pick
// (EditProjectModal's pattern), independent of the row's Save button.
function OrganizationRow({
  projectId, slot, org, canEdit,
}: {
  projectId: string;
  slot: ProjectOrganizationSlot;
  org?: ProjectOrganization;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(org?.name ?? '');
  const [orgRef, setOrgRef] = useState(org?.orgRef ?? '');
  const [contactName, setContactName] = useState(org?.contactName ?? '');
  const [contactEmail, setContactEmail] = useState(org?.contactEmail ?? '');

  // Re-sync the local buffer whenever the server row changes (e.g. after a
  // save, or the modal re-fetches): same pattern RfiDetailPage uses to
  // reset its own drafts when the underlying query data changes.
  useEffect(() => {
    setName(org?.name ?? '');
    setOrgRef(org?.orgRef ?? '');
    setContactName(org?.contactName ?? '');
    setContactEmail(org?.contactEmail ?? '');
  }, [org]);

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: projectKeys.organizations(projectId) });
  }

  const saveMutation = useMutation({
    mutationFn: () => upsertOrganization(projectId, slot, {
      name: name || undefined,
      orgRef: orgRef || undefined,
      contactName: contactName || undefined,
      contactEmail: contactEmail || undefined,
    }),
    onSuccess: invalidate,
  });

  const logoMutation = useMutation({
    mutationFn: (file: File) => uploadOrganizationLogo(projectId, slot, file),
    onSuccess: invalidate,
  });

  const dirty =
    name !== (org?.name ?? '') ||
    orgRef !== (org?.orgRef ?? '') ||
    contactName !== (org?.contactName ?? '') ||
    contactEmail !== (org?.contactEmail ?? '');

  return (
    <div className="py-2 border-b border-base-700/60 last:border-0">
      <div className="flex items-start gap-4">
        <div className="shrink-0 flex flex-col items-center gap-2 w-16">
          {org?.logoUrl ? (
            <img src={org.logoUrl} alt="" loading="lazy" className="w-10 h-10 object-contain rounded border border-base-600 bg-base-950" />
          ) : (
            <div className="w-10 h-10 rounded border border-dashed border-base-600 bg-base-900/60 flex items-center justify-center text-ink-500 text-xs text-center">
              No logo
            </div>
          )}
          {canEdit && (
            <label className="text-xs text-blueprint hover:text-blueprint-hover cursor-pointer text-center">
              {logoMutation.isPending ? 'Uploading…' : org?.logoUrl ? 'Change' : 'Upload'}
              <input
                type="file"
                accept="image/jpeg,image/png"
                className="hidden"
                disabled={logoMutation.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) logoMutation.mutate(file);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <div className="text-xs text-ink-500 font-medium">{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</div>
          <div className="grid grid-cols-2 gap-2">
            <input
              className="field-input !py-2 text-xs"
              placeholder="Organization name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!canEdit}
            />
            <input
              className="field-input !py-2 text-xs"
              placeholder="Reference"
              value={orgRef}
              onChange={(e) => setOrgRef(e.target.value)}
              disabled={!canEdit}
            />
            <input
              className="field-input !py-2 text-xs"
              placeholder="Contact name"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              disabled={!canEdit}
            />
            <input
              type="email"
              className="field-input !py-2 text-xs"
              placeholder="Contact email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              disabled={!canEdit}
            />
          </div>
          {saveMutation.isError && <p className="field-error">{apiErrorMessage(saveMutation.error)}</p>}
          {logoMutation.isError && <p className="field-error">{apiErrorMessage(logoMutation.error)}</p>}
        </div>

        {canEdit && dirty && (
          <button
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
            className="btn-primary !px-4 !py-2 shrink-0"
          >
            {saveMutation.isPending ? 'Saving…' : 'Save'}
          </button>
        )}
      </div>
    </div>
  );
}
