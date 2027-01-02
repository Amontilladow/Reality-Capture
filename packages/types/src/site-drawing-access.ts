import type { CompanyRole } from './user.types';
import { getOrgCategory } from './user.types';
import { VALID_FOR_SITE_USE_STATUSES, type SiteDrawingWorkflowStatus } from './site-drawing.types';
import { edarDownloadBlockReason, isEdarGoverned, type M4ReleaseStatus } from './edar.types';
import type { DocumentCategory } from './project-document.types';

// Who may do two specific things in the Site Drawing Hub, by company role. Shared by the API (which enforces
// the delete rule) and the web app (which decides whether to draw the Download PDF button), so the two cannot
// drift apart. Additive: nobody who could do these before loses anything.

// Full access to the Projects Documents Hub, RFIs and Reality Capture (Moe, 30 Dec 2026): the engineering team
// (its managers, coordinators, BIM staff, architects, engineers, draftsmen) and document control. Construction and
// QA/QC get nothing from this. Deleting keeps its own rules.
export function hasFullAccessByRole(role: CompanyRole | string | null | undefined): boolean {
  if (!role) return false;
  const category = getOrgCategory(role as CompanyRole);
  return category === 'engineering_team' || category === 'document_control';
}

// Draftsmen and BIM modelers (owner, 2 Jan 2027): create and view only, never approve. They keep the full
// access above for preparing drawings, models and RFIs, but approving (drawings, RFIs, Reality Capture,
// document approvals) and running an RFI (respond, clarify, close: manage_rfis / approve_rfis) stay with
// engineers and above. A Project Lead on the project still can, as for everyone.
export const DRAFTING_COMPANY_ROLES: readonly CompanyRole[] = [
  'architectural_draftsman', 'architectural_bim_modeler',
  'civil_draftsman', 'civil_bim_modeler',
  'mep_draftsman', 'mep_bim_modeler',
];
export function isDraftingRole(role: CompanyRole | string | null | undefined): boolean {
  return !!role && (DRAFTING_COMPANY_ROLES as readonly string[]).includes(role);
}

// Delete a drawing (and its whole revision history), in addition to the existing project-level grant
// 'manage_project_records' and Project Lead, which keep working exactly as before.
export const DRAWING_DELETE_COMPANY_ROLES: readonly CompanyRole[] = ['technical_coordinator'];

// Download the CURRENT revision as a PDF file: the whole Construction Team category, the Engineering Team and
// Document Control, the Engineering Manager, the Technical Coordinator and the Technical Manager. Superseded revisions stay view-only and watermarked for everyone (enforced by the API).
export const DRAWING_PDF_DOWNLOAD_COMPANY_ROLES: readonly CompanyRole[] = ['super_admin', 'company_admin', 'engineering_manager', 'technical_coordinator', 'technical_manager'];

// Construction Team downloads (Moe, 24 Dec 2026): "construction team should have access to download the approved
// copies only with our internal stamp". So for the Construction Team category (and not the full-download roles
// above), a download is allowed only for a CURRENT revision coded A or B (approved / approved with comments), and
// only as a PDF, because only a PDF carries the stamp. Everything else stays view-only in the browser for them.
export function downloadsApprovedOnlyByRole(role: CompanyRole | null | undefined): boolean {
  if (!role || DRAWING_PDF_DOWNLOAD_COMPANY_ROLES.includes(role)) return false;
  return getOrgCategory(role) === 'construction_team';
}

export function isApprovedForDownload(revision: { workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean }): boolean {
  return !revision.isSuperseded && VALID_FOR_SITE_USE_STATUSES.includes(revision.workflowStatus);
}

// Why a given revision can't be downloaded by this role, or null when it can. One wording for the API and the web.
export function drawingDownloadBlockReason(
  role: CompanyRole | null | undefined,
  revision: { workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean; storageKey?: string | null },
): string | null {
  if (!role || !canDownloadDrawingPdfByRole(role)) return 'Your role cannot download drawing files.';
  if (!downloadsApprovedOnlyByRole(role)) return null;
  if (!isApprovedForDownload(revision)) return 'Only approved copies (Code A or B) can be downloaded. You can still view this one.';
  const key = (revision.storageKey ?? '').toLowerCase();
  if (key && !key.endsWith('.pdf')) return 'Only stamped PDF copies can be downloaded. You can still view this file.';
  return null;
}

// The one download rule for every document in the Hub (API and web).
// Site Drawings (EDAR, Moe 24 Dec 2026): the same people as before may download (the role set above), but the
// Construction Team only a drawing M4 Engineering has RELEASED, and the Super Admin, Company Admin, Technical
// Coordinator and Technical Manager get an unreleased one only with the amber PENDING REVIEW stamp. A consultant's
// Code A/B alone never makes a Site Drawing downloadable for construction. Other categories keep their rule unchanged.
export function documentDownloadBlockReason(
  role: CompanyRole | null | undefined,
  revision: { workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean; storageKey?: string | null; m4ReleaseStatus?: M4ReleaseStatus | null },
  documentCategory: DocumentCategory | null | undefined,
): string | null {
  if (!isEdarGoverned(documentCategory)) return drawingDownloadBlockReason(role, revision);
  if (!role || !canDownloadDrawingPdfByRole(role)) return 'Your role cannot download drawing files.';
  const edar = edarDownloadBlockReason(role, revision);
  if (edar) return edar;
  // Construction Team: only a stamped PDF.
  if (downloadsApprovedOnlyByRole(role)) {
    const key = (revision.storageKey ?? '').toLowerCase();
    if (key && !key.endsWith('.pdf')) return 'Only stamped PDF copies can be downloaded. You can still view this file.';
  }
  return null;
}

/** What the signed-in user may do in one project's Documents Hub. Computed by the server, from the same rules as its routes. */
export interface DocumentHubPermissions {
  /** Add drawings, documents and revisions, and submit consultant comments. */
  add: boolean;
  /** Organizations, package details and the import review queue. */
  edit: boolean;
  /** Correct one drawing's register details. Wider than `edit`: the Construction Team may do this too. */
  editDetails: boolean;
  changeContractor: boolean;
  /** Set approval statuses and settle revision conflicts. */
  approve: boolean;
  /** Delete drawings and import activity. */
  delete: boolean;
}

export function canDeleteDrawingByRole(role: CompanyRole): boolean {
  return DRAWING_DELETE_COMPANY_ROLES.includes(role);
}

export function canDownloadDrawingPdfByRole(role: CompanyRole): boolean {
  return DRAWING_PDF_DOWNLOAD_COMPANY_ROLES.includes(role) || hasFullAccessByRole(role) || getOrgCategory(role) === 'construction_team';
}

// Who may correct a drawing's register details (number, title, revision, discipline, originator, zone, level,
// subcontractor): the same people who may download its PDF. The existing project-level paths (the Drawings
// category's 'edit' action, a 'manage_project_records' grant, Project Lead) keep working exactly as before.
export function canEditDrawingDetailsByRole(role: CompanyRole): boolean {
  return canDownloadDrawingPdfByRole(role);
}

// The discipline code is the segment right after the "SD" (shop drawing) segment of the drawing number:
//   P0059-K00555-M4C-XXXX-XX-SD-CW-000004  -> CW
//   P0059-K00555-M4C-RV06-00-SD-ST-000001  -> ST
// Returns undefined when the number does not follow that pattern (never guessed).
export function parseDisciplineFromDrawingNumber(drawingNumber: string | null | undefined): string | undefined {
  const m = /(?:^|-)SD-([A-Za-z]{2,3})(?:-|$)/i.exec((drawingNumber ?? '').trim());
  return m ? m[1].toUpperCase() : undefined;
}

// Delete an (unused) building from a project's hierarchy, in addition to the project-level grant
// 'manage_project_records' and Project Lead, which keep working exactly as before. The API still refuses
// when captures, issues, drawings etc. use the building.
export const BUILDING_DELETE_COMPANY_ROLES: readonly CompanyRole[] = [
  'super_admin', 'technical_coordinator', 'technical_manager', 'bim_coordinator', 'bim_lead', 'bim_manager',
];

// The Toolbox (GIS preparation, CAD tools): the Platform Owner, or everyone when the owner switches the tools on,
// and (Moe, 22 Dec 2026) the technical and BIM team by company role, plus (Moe, 24 Dec 2026) the Architectural and
// Civil BIM Coordinators. Those two get the Toolbox only, not building delete. Teams (Workforce) is NOT part of this:
// it stays super admin only.
export const TOOLBOX_TEAM_COMPANY_ROLES: readonly CompanyRole[] = [
  ...BUILDING_DELETE_COMPANY_ROLES, 'architectural_bim_coordinator', 'civil_bim_coordinator',
];

export function canUseToolboxByRole(role: CompanyRole | string | null | undefined): boolean {
  return TOOLBOX_TEAM_COMPANY_ROLES.includes(role as CompanyRole);
}

export function canDeleteBuildingByRole(role: CompanyRole): boolean {
  return BUILDING_DELETE_COMPANY_ROLES.includes(role);
}
