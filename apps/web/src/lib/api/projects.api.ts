import type { Project, Building, Level, Location, PaginationQuery, ProjectPhase, ProjectOrganizationSlot, CompanyRole, ModuleAccess, ProjectHierarchy, ProjectMember } from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost, apiPatch, apiPut, apiDelete, type MessageResponse } from './client';
import { presignedUpload, putToStorage } from './storage-upload';

export function listProjects(query?: PaginationQuery) {
  return apiGetWithMeta<Project[]>('/projects', { params: query });
}

export function getProject(id: string) {
  return apiGet<Project>(`/projects/${id}`);
}

export interface CreateProjectPayload {
  name: string;
  code?: string;
  description?: string;
  location?: string;
  country?: string;
  city?: string;
  startDate?: string;
  expectedEndDate?: string;
  orgCode?: string;
  clientName?: string;
  leadDesigner?: string;
  consultantName?: string;
  technicalAdvisor?: string;
  pmcName?: string;
  mainContractor?: string;
  subcontractor?: string;
}

export function createProject(payload: CreateProjectPayload) {
  return apiPost<Project>('/projects', payload);
}

export function updateProject(
  id: string,
  payload: Partial<CreateProjectPayload> & { status?: string; phase?: ProjectPhase; logoStorageKey?: string; stampStorageKey?: string },
) {
  return apiPatch<Project>(`/projects/${id}`, payload);
}

// ── Branding (logo/stamp, presigned-PUT) ───────────────────────────────────
export function getBrandingUploadUrl(projectId: string, filename: string, sizeBytes: number, kind: 'logo' | 'stamp') {
  return apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/branding/upload-url`,
    { filename, sizeBytes, kind },
  );
}

// Full client-side flow: request the presigned URL, PUT the file straight
// to storage, then save the resulting key on the project (reusing the
// normal update path; no separate "register" endpoint for branding).
export async function uploadProjectBranding(projectId: string, file: File, kind: 'logo' | 'stamp'): Promise<Project> {
  return presignedUpload(file, {
    requestUrl: () => getBrandingUploadUrl(projectId, file.name, file.size, kind),
    register: (storageKey) => updateProject(projectId, kind === 'logo' ? { logoStorageKey: storageKey } : { stampStorageKey: storageKey }),
  });
}

// ── Cover photo (Projects page door cards; super admin only, checked by the API) ──
// The PUT must carry the exact content type the URL was signed for, which the API returns with it.
export async function uploadProjectCover(projectId: string, file: File): Promise<{ coverImageUrl: string | null }> {
  const target = await apiPost<{ uploadUrl: string; storageKey: string; contentType: string }>(
    `/projects/${projectId}/cover/upload-url`, { filename: file.name, sizeBytes: file.size },
  );
  await putToStorage(target.uploadUrl, file, { contentType: target.contentType });
  return apiPut<{ coverImageUrl: string | null }>(`/projects/${projectId}/cover`, { storageKey: target.storageKey });
}

export const removeProjectCover = (projectId: string) =>
  apiPut<{ coverImageUrl: string | null }>(`/projects/${projectId}/cover`, { storageKey: null });

export type { ProjectHierarchy } from '@engineeringos/types';

export function getHierarchy(projectId: string) {
  return apiGet<ProjectHierarchy[]>(`/projects/${projectId}/hierarchy`);
}

export function createBuilding(projectId: string, payload: { name: string; code?: string; totalLevels?: number }) {
  return apiPost<Building>(`/projects/${projectId}/buildings`, payload);
}

export function updateBuilding(projectId: string, buildingId: string, payload: { name?: string; phase?: ProjectPhase }) {
  return apiPatch<Building>(`/projects/${projectId}/buildings/${buildingId}`, payload);
}

export function createLevel(
  projectId: string,
  buildingId: string,
  payload: { name: string; elevationM?: number; levelOrder: number },
) {
  return apiPost<Level>(`/projects/${projectId}/buildings/${buildingId}/levels`, payload);
}

export function createLocation(
  projectId: string,
  buildingId: string,
  levelId: string,
  payload: { name: string; description?: string },
) {
  return apiPost<Location>(`/projects/${projectId}/buildings/${buildingId}/levels/${levelId}/locations`, payload);
}

export function updateLocation(
  projectId: string,
  locationId: string,
  payload: { name?: string; description?: string; posXNorm?: number; posYNorm?: number; elementId?: string | null },
) {
  return apiPatch<Location>(`/projects/${projectId}/locations/${locationId}`, payload);
}

export function archiveLocation(projectId: string, locationId: string) {
  return apiDelete<Location>(`/projects/${projectId}/locations/${locationId}`);
}

export function convertPinToSnag(projectId: string, locationId: string) {
  return apiPost<{ id: string; snagNumber?: string }>(`/projects/${projectId}/locations/${locationId}/convert-to-snag`, {});
}

// ── Project organizations (Phase 4) ────────────────────────────────────────
// One row per configured stakeholder slot; an unconfigured slot simply
// isn't in this list (see projects.service.ts's getOrganizations()).
export interface ProjectOrganization {
  id: string;
  projectId: string;
  companyId: string;
  slot: ProjectOrganizationSlot;
  name?: string;
  orgRef?: string;
  contactName?: string;
  contactEmail?: string;
  logoStorageKey?: string;
  logoUrl?: string;
  /** Null until the super admin chooses; the defaults apply. */
  moduleAccess?: ModuleAccess | null;
  createdAt: string;
  updatedAt: string;
}

export function getOrganizations(projectId: string) {
  return apiGet<ProjectOrganization[]>(`/projects/${projectId}/organizations`);
}

export function setModuleAccess(projectId: string, slot: ProjectOrganizationSlot, modules: ModuleAccess) {
  return apiPut<ProjectOrganization>(`/projects/${projectId}/organizations/${slot}/access`, { modules });
}

export interface UpsertOrganizationPayload {
  name?: string;
  orgRef?: string;
  contactName?: string;
  contactEmail?: string;
  logoStorageKey?: string;
}

export function upsertOrganization(projectId: string, slot: ProjectOrganizationSlot, data: UpsertOrganizationPayload) {
  return apiPut<ProjectOrganization>(`/projects/${projectId}/organizations/${slot}`, data);
}

export function getOrganizationLogoUploadUrl(projectId: string, slot: ProjectOrganizationSlot, filename: string, sizeBytes: number) {
  return apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/organizations/${slot}/logo-upload-url`,
    { filename, sizeBytes },
  );
}

// Full client-side flow, same shape as uploadProjectBranding() above:
// request the presigned URL, PUT the file straight to storage, then save
// the resulting key on the organization row (reusing the normal upsert
// path; no separate "register" endpoint).
export async function uploadOrganizationLogo(projectId: string, slot: ProjectOrganizationSlot, file: File): Promise<ProjectOrganization> {
  return presignedUpload(file, {
    requestUrl: () => getOrganizationLogoUploadUrl(projectId, slot, file.name, file.size),
    register: (storageKey) => upsertOrganization(projectId, slot, { logoStorageKey: storageKey }),
  });
}

// ── Project organization membership (RBAC Phase 4) ─────────────────────────
// Which of the project's 5 stakeholder slots an existing project member
// personally belongs to; distinct from both their own project role
// (ProjectMember.role below) and the slot's own branding/contact row
// (ProjectOrganization above, which has no user link at all).
export interface ProjectOrganizationMember {
  id: string;
  slot: ProjectOrganizationSlot;
  addedAt: string;
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl?: string;
}

export function getOrganizationMembers(projectId: string) {
  return apiGet<ProjectOrganizationMember[]>(`/projects/${projectId}/organizations/members`);
}

// The target must already be a project member (see ProjectsService.
// addOrganizationMember()'s own comment): add them via addMember() below
// first if they aren't one yet.
export function addOrganizationMember(projectId: string, slot: ProjectOrganizationSlot, userId: string) {
  return apiPost<ProjectOrganizationMember>(`/projects/${projectId}/organizations/${slot}/members`, { userId });
}

// Several people in one action (membership + organization together; an existing member's role is never changed).
export function bulkAddMembers(projectId: string, body: { userIds: string[]; role?: 'viewer' | 'project_lead'; organizationSlot?: ProjectOrganizationSlot }) {
  return apiPost<{ added: number; alreadyMembers: number; organizationSlot: ProjectOrganizationSlot | null }>(`/projects/${projectId}/members/bulk`, body);
}

// Set (slot) or clear (null) the organization of several existing members at once.
export function bulkSetOrganization(projectId: string, body: { userIds: string[]; slot: ProjectOrganizationSlot | null }) {
  return apiPost<{ updated: number; slot: ProjectOrganizationSlot | null }>(`/projects/${projectId}/organizations/members/bulk`, body);
}

export function removeOrganizationMember(projectId: string, userId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/organizations/members/${userId}`);
}

export type { ProjectMember };

// Everyone who can be assigned work on the project: members, all-projects management roles and
// explicit grants. `role` is the project role for members, the company role for everyone else.
export function getAssignableMembers(projectId: string) {
  return apiGet<ProjectMember[]>(`/projects/${projectId}/assignable-members`);
}

export function getMembers(projectId: string) {
  return apiGet<ProjectMember[]>(`/projects/${projectId}/members`);
}

export function addMember(projectId: string, payload: { userId: string; role: string }) {
  return apiPost<ProjectMember>(`/projects/${projectId}/members`, payload);
}

export function removeMember(projectId: string, userId: string) {
  return apiDelete<MessageResponse>(`/projects/${projectId}/members/${userId}`);
}

export interface PermissionGrant {
  id: string;
  permission: string;
  grantedAt: string;
  userId: string;
  firstName?: string;
  lastName?: string;
  email: string;
  grantedByFirstName?: string;
  grantedByLastName?: string;
}

export function getPermissionGrants(projectId: string) {
  return apiGet<PermissionGrant[]>(`/projects/${projectId}/permission-grants`);
}

export function grantPermission(projectId: string, payload: { userId: string; permission: string }) {
  return apiPost<PermissionGrant>(`/projects/${projectId}/permission-grants`, payload);
}

export function revokePermission(projectId: string, userId: string, permission: string) {
  return apiDelete<MessageResponse>(`/projects/${projectId}/permission-grants/${userId}/${permission}`);
}

// Invite a person and, in the same action, record which party they represent on this project. The slot is a
// project designation only; it never changes the invitee's company role.
export function inviteToProject(projectId: string, payload: { email: string; organizationSlot?: ProjectOrganizationSlot; companyRole?: CompanyRole }) {
  return apiPost<{ id?: string; email?: string; invitationSent?: boolean; invitationToken?: string; userId: string | null; organizationSlot: ProjectOrganizationSlot | null; message?: string }>(
    `/projects/${projectId}/invitations`, payload);
}

export function deleteBuilding(projectId: string, buildingId: string) {
  return apiDelete<{ id: string; deleted: boolean }>(`/projects/${projectId}/buildings/${buildingId}`);
}

// This project's own join code. Separate from the company-wide sign-up code: replacing it affects this project only.
export interface ProjectJoinCode { joinCode: string | null; available: boolean }
export function getProjectJoinCode(projectId: string) {
  return apiGet<ProjectJoinCode>(`/projects/${projectId}/join-link`);
}
export function regenerateProjectJoinCode(projectId: string) {
  return apiPost<ProjectJoinCode>(`/projects/${projectId}/join-link/regenerate`, {});
}

// Asking to join a project through its link: only for a signed-in, approved member of the company. It files a request.
export function requestToJoinProject(code: string) {
  return apiPost<{ status: 'pending' | 'member'; projectId: string; projectName: string }>('/projects/join', { code });
}
export interface ProjectJoinRequest { id: string; userId: string; requestedAt: string; firstName: string; lastName: string; email: string; companyRole: string }
export function getProjectJoinRequests(projectId: string) {
  return apiGet<ProjectJoinRequest[]>(`/projects/${projectId}/join-requests`);
}
export function decideProjectJoinRequest(projectId: string, requestId: string, payload: { approve: boolean; role?: string }) {
  return apiPost<{ id: string; status: string }>(`/projects/${projectId}/join-requests/${requestId}/decision`, payload);
}
