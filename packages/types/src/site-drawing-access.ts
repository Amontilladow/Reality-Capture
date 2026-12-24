import type { CompanyRole } from './user.types';
import { getOrgCategory } from './user.types';

// Who may do two specific things in the Site Drawing Hub, by company role. Shared by the API (which enforces
// the delete rule) and the web app (which decides whether to draw the Download PDF button), so the two cannot
// drift apart. Additive: nobody who could do these before loses anything.

// Delete a drawing (and its whole revision history), in addition to the existing project-level grant
// 'manage_project_records' and Project Lead, which keep working exactly as before.
export const DRAWING_DELETE_COMPANY_ROLES: readonly CompanyRole[] = ['technical_coordinator'];

// Download the CURRENT revision as a PDF file: the whole Construction Team category, the Technical Coordinator
// and the Technical Manager. Superseded revisions stay view-only and watermarked for everyone (enforced by the API).
export const DRAWING_PDF_DOWNLOAD_COMPANY_ROLES: readonly CompanyRole[] = ['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager'];

export function canDeleteDrawingByRole(role: CompanyRole): boolean {
  return DRAWING_DELETE_COMPANY_ROLES.includes(role);
}

export function canDownloadDrawingPdfByRole(role: CompanyRole): boolean {
  return DRAWING_PDF_DOWNLOAD_COMPANY_ROLES.includes(role) || getOrgCategory(role) === 'construction_team';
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
