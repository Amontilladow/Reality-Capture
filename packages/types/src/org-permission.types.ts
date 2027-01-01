import type { OrgCategory } from './user.types';

// Declarative module x category permission matrix (create/view/edit/approve/
// close per organizational category). Checked by
// OrgCategoryPermissionService (apps/api/src/common/authorization/
// org-category-permission.service.ts): this file is pure data/types, kept
// in the shared package so both API and web can read it without duplicating
// the table.
//
// The view-only rule for senior management on Risk Register, Reports,
// Snagging reads, BuildLens, BuildLens Captures and the AI Assistant is not
// part of this matrix: it is a single narrower restriction, see
// SECTION_7_VIEW_ONLY_COMPANY_ROLES in user.types.ts.
//
// Subcontractor access also needs an ownership check (own company's / own
// created records only) that a flat category table can't express, so
// OrgCategoryPermissionService checks project subcontractors as a separate path.
export const ORG_MODULES = [
  'rfis',
  'drawings',
  // Issues + Snagging share one line of the matrix ("Issues/Snags");
  // both apps/api/src/modules/issues and apps/api/src/modules/snagging
  // are checked against this one module key.
  'issues_snags',
  // Raising and editing issues: every team member except management (owner, 1 Jan 2027). Snags, captures and
  // closing issues stay on 'issues_snags'.
  'issues',
  'bim',
  // "QAQC Checklists / Inspections"; covers
  // both apps/api/src/modules/qa-inspections (qa_inspections, literally "inspections")
  // and apps/api/src/modules/qaqc (NCR/SOR/WIR/MIR records), since both are
  // QAQC-domain record types distinct from the issues_snags module above.
  'qaqc_checklists',
  // Submittals + Transmittals share the "Document Approvals" line.
  'document_approvals',
] as const;

export type OrgModule = typeof ORG_MODULES[number];

export const ORG_ACTIONS = ['create', 'view', 'edit', 'approve', 'close'] as const;
export type OrgAction = typeof ORG_ACTIONS[number];

type ModuleCategoryMatrix = Record<OrgModule, Record<OrgCategory, readonly OrgAction[]>>;

// Two entries go beyond the literal summary table:
//  1. document_control holds everything engineering_team holds (owner, 31 Dec 2026), and also 'close', because
//     the RFI lifecycle has Document Control log, route and close RFIs.
//  2. Document Approvals: management has 'view' with 'approve', since
//     approving something you cannot view isn't meaningful.
//
// engineering_manager holds every action on every module: OrgCategoryPermissionService actually
// bypasses the matrix lookup entirely for this category (so a future edit
// to this table can never accidentally narrow Engineering Manager's access),
// but the full row is still spelled out here so the table reads correctly
// as documentation on its own.
export const CATEGORY_PERMISSION_MATRIX: ModuleCategoryMatrix = {
  rfis: {
    management: ['view'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    construction_team: ['create', 'view', 'edit'],
    engineering_team: ['view', 'approve'],
    qaqc_team: ['view'],
    document_control: ['create', 'view', 'edit', 'approve', 'close'],
    view_only: ['view'],
    consultant_reviewer: ['view', 'approve'],
    subcontractor: ['create', 'view', 'edit'],
  },
  drawings: {
    management: ['view'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    // Owner's conflict resolution: the new matrix wins over the pre-existing
    // SiteRoleRestrictionGuard full-access allowlist for construction_manager/
    // project_engineer company roles; those two are narrowed to view-only
    // here. site_engineer (a ProjectRole, a separate axis) keeps its
    // existing Drawings access unchanged; see drawings.controller.ts.
    construction_team: ['view'],
    engineering_team: ['create', 'view', 'edit', 'approve'],
    qaqc_team: ['view'],
    document_control: ['create', 'view', 'edit', 'approve', 'close'],
    view_only: ['view'],
    consultant_reviewer: ['view'],
    subcontractor: ['view'],
  },
  issues_snags: {
    management: ['view'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    construction_team: ['create', 'view', 'edit'],
    engineering_team: ['create', 'view', 'edit'],
    qaqc_team: ['create', 'view', 'edit', 'approve', 'close'],
    document_control: ['create', 'view', 'edit'],
    view_only: ['view'],
    consultant_reviewer: ['view'],
    subcontractor: ['create', 'view'],
  },
  issues: {
    management: ['view'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    construction_team: ['create', 'view', 'edit'],
    engineering_team: ['create', 'view', 'edit'],
    qaqc_team: ['create', 'view', 'edit', 'approve', 'close'],
    document_control: ['create', 'view', 'edit'],
    view_only: ['create', 'view', 'edit'],
    consultant_reviewer: ['create', 'view', 'edit'],
    subcontractor: ['create', 'view'],
  },
  bim: {
    management: ['view'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    construction_team: ['view'],
    engineering_team: ['create', 'view', 'edit', 'approve'],
    qaqc_team: ['view'],
    document_control: ['create', 'view', 'edit', 'approve', 'close'],
    view_only: ['view'],
    consultant_reviewer: ['view'],
    subcontractor: [],
  },
  qaqc_checklists: {
    management: ['view'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    // "only on close-out items assigned to them" is an item-level ownership
    // condition this flat category table can't express; enforced as an
    // additional assigned-to check in qa.service.ts/qaqc.service.ts on top
    // of this category grant, not here.
    construction_team: ['view', 'edit'],
    engineering_team: ['view'],
    qaqc_team: ['create', 'view', 'edit', 'approve', 'close'],
    document_control: ['view'],
    view_only: ['view'],
    consultant_reviewer: ['view'],
    subcontractor: ['view', 'edit'],
  },
  document_approvals: {
    management: ['view', 'approve'],
    engineering_manager: ['create', 'view', 'edit', 'approve', 'close'],
    construction_team: ['create', 'view'],
    engineering_team: ['view', 'approve'],
    qaqc_team: ['view'],
    document_control: ['create', 'view', 'edit', 'approve', 'close'],
    view_only: ['view'],
    consultant_reviewer: ['view', 'approve'],
    subcontractor: ['create', 'view'],
  },
};

export function categoryCan(category: OrgCategory, module: OrgModule, action: OrgAction): boolean {
  return CATEGORY_PERMISSION_MATRIX[module][category].includes(action);
}
