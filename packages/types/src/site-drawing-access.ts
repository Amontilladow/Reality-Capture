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
