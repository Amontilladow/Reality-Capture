// ── RBAC ─────────────────────────────────────────────────────────────────────

export const COMPANY_ROLES = [
  'super_admin',
  'company_admin',
  'technical_director',
  'engineering_manager',
  'bim_manager',
  'project_manager',
  'construction_manager',
  'qa_qc_manager',
  'commercial_manager',
  'consultant',
  'client_representative',
  'project_engineer',
  // ── Org-category sprint additions (see ORG_CATEGORIES/getOrgCategory below) ──
  // Exact title matches from the owner's organizational chart, category
  // "Management" (1.1-1.3; 1.4 is engineering_manager above, already existed).
  // Nobody holds these until explicitly assigned via the existing company-role
  // admin UI (ManageMembersModal): purely additive, same non-breaking
  // ALTER TYPE ADD VALUE pattern already used for project_engineer (063) and
  // subcontractor (070).
  'chairman',
  'general_manager',
  'operations_manager',
  // Category "Document Control" (5.1-5.2) had NO company-wide title at all
  // before this; 'document_controller' only existed as a per-project
  // ProjectRole (project_members.role), a different axis entirely (see
  // ProjectRole below). These are the company-wide equivalents.
  'project_document_controller',
  'document_control_assistant',
  // Interim, deliberately generic stand-ins for the 8 individual-contributor
  // titles the org chart lists under Engineering Team (Architect, Structural/
  // Mechanical/Electrical Engineer, Draftsman, BIM Coordinator, BIM Modeler,
  // Materials Engineer) and QAQC Team (QAQC Engineer, QAQC Inspector) that
  // have no company-wide role today beyond the *_manager titles. This sprint
  // is scoped to category-level enforcement only (see ORG_CATEGORIES): full
  // per-title granularity for these 8 is an explicit future extension point
  // (see ORG_TITLES), not built here. Until then, anyone hired into one of
  // those 8 titles is assigned one of these two so they're at least correctly
  // categorized.
  'engineering_team_member',
  'qaqc_team_member',
  // ── Real job titles (owner's decision, Dec 2026): every person signs up
  // with their actual job, grouped by discipline (see COMPANY_ROLE_PICKER_
  // GROUPS below). They replace the generic engineering_team_member /
  // qaqc_team_member, now retired. Permissions still come from each
  // title's org category, unchanged (COMPANY_ROLE_TO_ORG_CATEGORY).
  'project_director',
  'architect',
  'architectural_draftsman',
  'architectural_bim_modeler',
  'civil_engineer',
  'structural_engineer',
  'geotechnical_engineer',
  'land_surveyor',
  'civil_draftsman',
  'civil_bim_modeler',
  'mechanical_engineer',
  'electrical_engineer',
  'plumbing_engineer',
  'fire_fighting_engineer',
  'mep_coordinator',
  'mep_draftsman',
  'mep_bim_modeler',
  'technical_manager',
  'bim_coordinator',
  'technical_coordinator',
  'architectural_bim_coordinator',
  'mechanical_engineer_general',
  'senior_mechanical_engineer_general',
  'materials_engineer',
  'qaqc_engineer',
  'qaqc_inspector',
  // Second batch (owner, Dec 2026): split operations managers, MEP GM, BIM
  // lead / civil BIM coordinator, project admin, IT manager.
  'civil_operations_manager',
  'mep_operations_manager',
  'mep_general_manager',
  'it_manager',
  'civil_bim_coordinator',
  'bim_lead',
  'project_admin',
  // Main contractor's authority / stakeholder approvals engineer (NOCs from
  // Civil Defence, utilities, municipality, etc.).
  'noc_engineer',
  // Senior grade of every engineering title (owner's rule: engineers always
  // come in a normal and a Sr. grade). Same team and access as the base title.
  'senior_architect',
  'senior_civil_engineer',
  'senior_structural_engineer',
  'senior_geotechnical_engineer',
  'senior_mechanical_engineer',
  'senior_electrical_engineer',
  'senior_plumbing_engineer',
  'senior_fire_fighting_engineer',
  'senior_materials_engineer',
  'senior_project_engineer',
  'senior_qaqc_engineer',
  'senior_noc_engineer',
  // Client / Employer team (owner, Dec 2026). Client Project Director and
  // Client Project Manager sit in the 'management' category (view everything
  // plus final approval on document approvals); everyone else is view only.
  'client_project_director',
  'client_project_manager',
  'development_manager',
  'senior_client_civil_engineer',
  'client_civil_engineer',
  'senior_client_mep_engineer',
  'client_mep_engineer',
  'client_contracts_manager',
  'client_document_controller',
  'client_facility_manager',
  // PMC team (owner, Dec 2026): 'consultant_reviewer' access; the PMC
  // Document Controller is view only.
  'pmc_project_director',
  'pmc_project_manager',
  'senior_pmc_civil_engineer',
  'pmc_civil_engineer',
  'senior_pmc_mep_engineer',
  'pmc_mep_engineer',
  'senior_pmc_planning_engineer',
  'pmc_planning_engineer',
  'senior_pmc_qaqc_engineer',
  'pmc_qaqc_engineer',
  'pmc_cost_manager',
  'pmc_contracts_manager',
  'pmc_hse_manager',
  'pmc_document_controller',
  // Lead Design Consultant team (owner, Dec 2026): 'consultant_reviewer';
  // the LDC Document Controller is view only.
  'ldc_design_director',
  'ldc_design_manager',
  'senior_ldc_architect',
  'ldc_architect',
  'senior_ldc_structural_engineer',
  'ldc_structural_engineer',
  'senior_ldc_mechanical_engineer',
  'ldc_mechanical_engineer',
  'senior_ldc_electrical_engineer',
  'ldc_electrical_engineer',
  'ldc_bim_manager',
  'ldc_document_controller',
  // Planning in every company (owner's rule: each party has a Planning
  // Manager, Sr. Planning Engineer and Planning Engineer; enforced by test).
  'planning_manager',
  'senior_planning_engineer',
  'planning_engineer',
  'client_planning_manager',
  'senior_client_planning_engineer',
  'client_planning_engineer',
  'pmc_planning_manager',
  'ldc_planning_manager',
  'senior_ldc_planning_engineer',
  'ldc_planning_engineer',
  // Supervision Consultant team ('consultant_reviewer'; site-facing members
  // also respond to and confirm WIR/MIR, see qaqc-roles.ts) and
  // Sustainability / Environmental Engineers (main contractor, LDC).
  'senior_resident_engineer',
  'resident_engineer',
  'senior_supervision_civil_engineer',
  'supervision_civil_engineer',
  'senior_supervision_mechanical_engineer',
  'supervision_mechanical_engineer',
  'senior_supervision_electrical_engineer',
  'supervision_electrical_engineer',
  'supervision_planning_manager',
  'senior_supervision_planning_engineer',
  'supervision_planning_engineer',
  'senior_supervision_qaqc_engineer',
  'supervision_qaqc_engineer',
  'senior_supervision_sustainability_engineer',
  'supervision_sustainability_engineer',
  'civil_site_inspector',
  'mep_site_inspector',
  'supervision_hse_officer',
  'supervision_document_controller',
  'senior_sustainability_engineer',
  'sustainability_engineer',
  'senior_ldc_sustainability_engineer',
  'ldc_sustainability_engineer',
  // Third-party structural design checker (owner, Dec 2026): only these two
  // positions, 'consultant_reviewer' access.
  'tp_design_manager',
  'senior_tp_structural_engineer',
  // Cost Consultant / Quantity Surveyor (owner, Dec 2026): view only.
  'cost_consultant_director',
  'cost_manager',
  'senior_quantity_surveyor',
  'quantity_surveyor',
  'cost_consultant_planning_manager',
  'senior_cost_consultant_planning_engineer',
  'cost_consultant_planning_engineer',
  'cost_consultant_document_controller',
  // Subcontractor staff (owner, Dec 2026): the main contractor's positions
  // (except company management), prefixed 'Subcontractor'. Access: the
  // 'subcontractor' org category plus SubcontractorRfiAccessGuard.
  'sub_project_director',
  'sub_project_manager',
  'sub_construction_manager',
  'sub_planning_manager',
  'sub_senior_planning_engineer',
  'sub_planning_engineer',
  'sub_senior_project_engineer',
  'sub_project_engineer',
  'sub_senior_noc_engineer',
  'sub_noc_engineer',
  'sub_senior_architect',
  'sub_architect',
  'sub_architectural_draftsman',
  'sub_architectural_bim_modeler',
  'sub_senior_civil_engineer',
  'sub_civil_engineer',
  'sub_senior_structural_engineer',
  'sub_structural_engineer',
  'sub_senior_geotechnical_engineer',
  'sub_geotechnical_engineer',
  'sub_land_surveyor',
  'sub_civil_bim_coordinator',
  'sub_civil_draftsman',
  'sub_civil_bim_modeler',
  'sub_senior_mechanical_engineer',
  'sub_mechanical_engineer',
  'sub_senior_electrical_engineer',
  'sub_electrical_engineer',
  'sub_senior_plumbing_engineer',
  'sub_plumbing_engineer',
  'sub_senior_fire_fighting_engineer',
  'sub_fire_fighting_engineer',
  'sub_mep_coordinator',
  'sub_mep_draftsman',
  'sub_mep_bim_modeler',
  'sub_technical_manager',
  'sub_bim_manager',
  'sub_bim_lead',
  'sub_bim_coordinator',
  'sub_senior_materials_engineer',
  'sub_materials_engineer',
  'sub_senior_sustainability_engineer',
  'sub_sustainability_engineer',
  'sub_qa_qc_manager',
  'sub_senior_qaqc_engineer',
  'sub_qaqc_engineer',
  'sub_qaqc_inspector',
  'sub_project_document_controller',
  'sub_project_admin',
  'sub_document_control_assistant',
  // Dormant parties (owner, Dec 2026): defined but not offered anywhere yet
  // (DORMANT_COMPANY_ROLES): suppliers, T&C agent, third-party lab,
  // authorities, HSE consultant, facility management. View only until
  // switched on, when their real access is decided.
  'supplier_account_manager',
  'senior_supplier_technical_engineer',
  'supplier_technical_engineer',
  'supplier_planning_manager',
  'senior_supplier_planning_engineer',
  'supplier_planning_engineer',
  'supplier_document_controller',
  'tc_manager',
  'senior_tc_mechanical_engineer',
  'tc_mechanical_engineer',
  'senior_tc_electrical_engineer',
  'tc_electrical_engineer',
  'tc_planning_manager',
  'senior_tc_planning_engineer',
  'tc_planning_engineer',
  'tc_document_controller',
  'lab_manager',
  'senior_lab_materials_engineer',
  'lab_materials_engineer',
  'lab_technician',
  'lab_planning_manager',
  'senior_lab_planning_engineer',
  'lab_planning_engineer',
  'lab_document_controller',
  'authority_inspector',
  'senior_authority_engineer',
  'authority_engineer',
  'hse_consultant_manager',
  'senior_hse_consultant_engineer',
  'hse_consultant_engineer',
  'hse_consultant_officer',
  'hse_consultant_planning_manager',
  'senior_hse_consultant_planning_engineer',
  'hse_consultant_planning_engineer',
  'hse_consultant_document_controller',
  'fm_manager',
  'senior_fm_maintenance_engineer',
  'fm_maintenance_engineer',
  'fm_planning_manager',
  'senior_fm_planning_engineer',
  'fm_planning_engineer',
  'fm_document_controller',
] as const;

// construction_manager and project_engineer are site-facing, deliberately
// restricted operational roles (CTO spec): full working access to Floor
// Plans/Issues/Snagging, read-only everywhere else, no access to project
// settings/user management/billing; enforced by SiteRoleRestrictionGuard
// (common/guards/site-role-restriction.guard.ts), not by weight. The
// restricted "Site Engineer" identity is a third, separate case: it reuses
// the existing PROJECT-level PROJECT_ROLES 'site_engineer' value below
// (project_members.role), not a company role, since it's a per-project
// identity rather than a company-wide one; the same guard checks both
// dimensions.
export const SITE_RESTRICTED_COMPANY_ROLES: readonly CompanyRole[] = ['construction_manager', 'project_engineer', 'senior_project_engineer'];

export type CompanyRole = typeof COMPANY_ROLES[number];

// What a newly-invited person can request for themselves at signup, before
// admin approval; excludes super_admin, which must always be granted
// deliberately by an existing admin, never self-selected even as a request.
// Roles retired by the owner: kept in COMPANY_ROLES only because the
// Postgres company_role_enum can't safely drop a value; nobody holds them
// (migration 089 moved every holder to its replacement) and nothing can
// assign or request them. technical_director -> engineering_manager;
// engineering_team_member / qaqc_team_member -> the real job titles below
// (existing holders keep theirs until an admin picks the right title);
// operations_manager -> Operations Manager – Civil / – MEP; consultant ->
// removed (an outside consultant isn't company management; owner's decision).
export const RETIRED_COMPANY_ROLES = ['technical_director', 'engineering_team_member', 'qaqc_team_member', 'operations_manager', 'consultant'] as const;
export type RetiredCompanyRole = typeof RETIRED_COMPANY_ROLES[number];

// What an admin can assign (invite, approve, change role).
// Parties defined for later but not offered yet (owner: "keep away from the
// front end till needed"). To switch one on: give its titles real access in
// COMPANY_ROLE_TO_ORG_CATEGORY, add a COMPANY_ROLE_PICKER_GROUPS entry, and
// remove them from this list.
export const DORMANT_COMPANY_ROLES = [
  'supplier_account_manager',
  'senior_supplier_technical_engineer',
  'supplier_technical_engineer',
  'supplier_planning_manager',
  'senior_supplier_planning_engineer',
  'supplier_planning_engineer',
  'supplier_document_controller',
  'tc_manager',
  'senior_tc_mechanical_engineer',
  'tc_mechanical_engineer',
  'senior_tc_electrical_engineer',
  'tc_electrical_engineer',
  'tc_planning_manager',
  'senior_tc_planning_engineer',
  'tc_planning_engineer',
  'tc_document_controller',
  'lab_manager',
  'senior_lab_materials_engineer',
  'lab_materials_engineer',
  'lab_technician',
  'lab_planning_manager',
  'senior_lab_planning_engineer',
  'lab_planning_engineer',
  'lab_document_controller',
  'authority_inspector',
  'senior_authority_engineer',
  'authority_engineer',
  'hse_consultant_manager',
  'senior_hse_consultant_engineer',
  'hse_consultant_engineer',
  'hse_consultant_officer',
  'hse_consultant_planning_manager',
  'senior_hse_consultant_planning_engineer',
  'hse_consultant_planning_engineer',
  'hse_consultant_document_controller',
  'fm_manager',
  'senior_fm_maintenance_engineer',
  'fm_maintenance_engineer',
  'fm_planning_manager',
  'senior_fm_planning_engineer',
  'fm_planning_engineer',
  'fm_document_controller',
] as const;
export type DormantCompanyRole = typeof DORMANT_COMPANY_ROLES[number];

export const ASSIGNABLE_COMPANY_ROLES = COMPANY_ROLES.filter(
  (r): r is Exclude<CompanyRole, RetiredCompanyRole | DormantCompanyRole> =>
    !(RETIRED_COMPANY_ROLES as readonly string[]).includes(r) && !(DORMANT_COMPANY_ROLES as readonly string[]).includes(r),
);

export const SELF_REQUESTABLE_COMPANY_ROLES = ASSIGNABLE_COMPANY_ROLES.filter(
  (r): r is Exclude<CompanyRole, 'super_admin' | RetiredCompanyRole | DormantCompanyRole> => r !== 'super_admin',
);

export const PROJECT_ROLES = [
  'project_lead',
  'site_engineer',
  'surveyor',
  'document_controller',
  'capture_operator',
  'viewer',
  // An outside subcontractor-company user invited onto this one project,
  // not a same-company employee like every role above. Enforced by
  // SubcontractorRfiAccessGuard (common/guards/subcontractor-rfi-access.guard.ts):
  // every request outside the RFI module is blocked outright (not just
  // writes, unlike SiteRoleRestrictionGuard's read-everywhere/write-nowhere
  // shape; a subcontractor shouldn't see Issues/Documents/financials/etc.
  // at all), reviewer-only RFI workflow transitions (respond/close/etc.)
  // are blocked outright, and writes to any RFI's own record/attachments
  // are ownership-checked (must be raised_by_organization_slot =
  // 'subcontractor' AND created by this user). Still a plain `users` row
  // under the project owner's own company_id (no cross-tenant RLS change;
  // see that guard's own header comment) invited the same way any other
  // project member is.
  'subcontractor',
] as const;

export type ProjectRole = typeof PROJECT_ROLES[number];

// Permission hierarchy: higher index = more access
export const COMPANY_ROLE_WEIGHT: Record<CompanyRole, number> = {
  super_admin: 100,
  company_admin: 90,
  technical_director: 80,
  engineering_manager: 70,
  bim_manager: 65,
  project_manager: 60,
  construction_manager: 55,
  qa_qc_manager: 50,
  commercial_manager: 45,
  consultant: 30,
  client_representative: 20,
  // Weight only matters here for the existing @Roles() minimum-weight
  // gates elsewhere in the app; this sits below every one of them (the
  // lowest existing gate requires weight >= 60), so it never accidentally
  // passes an elevated-action check. The actual restriction (full working
  // access to Floor Plans/Issues/Snagging, read-only elsewhere) is
  // enforced separately by SiteRoleRestrictionGuard, not by this number.
  project_engineer: 35,
  // New Management-category titles (org chart 1.1-1.3): despite sitting
  // above company_admin on the org chart, these are DELIBERATELY LOW
  // weight, below every existing @Roles()-gated action in the app (the
  // lowest existing gate requires weight >= 60; see project_engineer's own
  // comment above). A first attempt gave them a weight reflecting their
  // org-chart seniority (90+): that silently passed every existing
  // @Roles('company_admin', 'engineering_manager')-gated route elsewhere in
  // the codebase (RolesGuard's check is userWeight >= MIN of the named
  // roles' weights, i.e. >= engineering_manager's 70), since these titles
  // are view-only everywhere per OrgCategoryPermissionService's matrix, not
  // broadly privileged. Weight here must stay low; their actual, correct
  // access comes entirely from the category matrix (view-only on most
  // modules, plus the section-7 restriction; see
  // SECTION_7_VIEW_ONLY_COMPANY_ROLES), never from this number.
  chairman: 15,
  general_manager: 14,
  operations_manager: 13,
  // New Document Control company-wide titles (org chart 5.1-5.2).
  project_document_controller: 55,
  document_control_assistant: 25,
  // Interim individual-contributor placeholders (see COMPANY_ROLES comment).
  engineering_team_member: 25,
  qaqc_team_member: 25,
  // Real job titles: low weight like the generic roles they replace (their
  // access comes from the category matrix); Project Director sits with
  // Project Manager, which can invite people.
  project_director: 60,
  architect: 25,
  architectural_draftsman: 25,
  architectural_bim_modeler: 25,
  civil_engineer: 25,
  structural_engineer: 25,
  geotechnical_engineer: 25,
  land_surveyor: 25,
  civil_draftsman: 25,
  civil_bim_modeler: 25,
  mechanical_engineer: 25,
  electrical_engineer: 25,
  plumbing_engineer: 25,
  fire_fighting_engineer: 25,
  mep_coordinator: 25,
  mep_draftsman: 25,
  mep_bim_modeler: 25,
  technical_manager: 25,
  bim_coordinator: 25,
  technical_coordinator: 25,
  architectural_bim_coordinator: 25,
  mechanical_engineer_general: 25,
  senior_mechanical_engineer_general: 25,
  materials_engineer: 25,
  qaqc_engineer: 25,
  qaqc_inspector: 25,
  civil_operations_manager: 13,
  mep_operations_manager: 13,
  mep_general_manager: 14,
  it_manager: 30,
  civil_bim_coordinator: 25,
  bim_lead: 25,
  project_admin: 25,
  noc_engineer: 25,
  senior_architect: 25,
  senior_civil_engineer: 25,
  senior_structural_engineer: 25,
  senior_geotechnical_engineer: 25,
  senior_mechanical_engineer: 25,
  senior_electrical_engineer: 25,
  senior_plumbing_engineer: 25,
  senior_fire_fighting_engineer: 25,
  senior_materials_engineer: 25,
  senior_project_engineer: 35,
  senior_qaqc_engineer: 25,
  senior_noc_engineer: 25,
  client_project_director: 20,
  client_project_manager: 20,
  development_manager: 20,
  senior_client_civil_engineer: 20,
  client_civil_engineer: 20,
  senior_client_mep_engineer: 20,
  client_mep_engineer: 20,
  client_contracts_manager: 20,
  client_document_controller: 20,
  client_facility_manager: 20,
  pmc_project_director: 20,
  pmc_project_manager: 20,
  senior_pmc_civil_engineer: 20,
  pmc_civil_engineer: 20,
  senior_pmc_mep_engineer: 20,
  pmc_mep_engineer: 20,
  senior_pmc_planning_engineer: 20,
  pmc_planning_engineer: 20,
  senior_pmc_qaqc_engineer: 20,
  pmc_qaqc_engineer: 20,
  pmc_cost_manager: 20,
  pmc_contracts_manager: 20,
  pmc_hse_manager: 20,
  pmc_document_controller: 20,
  ldc_design_director: 20,
  ldc_design_manager: 20,
  senior_ldc_architect: 20,
  ldc_architect: 20,
  senior_ldc_structural_engineer: 20,
  ldc_structural_engineer: 20,
  senior_ldc_mechanical_engineer: 20,
  ldc_mechanical_engineer: 20,
  senior_ldc_electrical_engineer: 20,
  ldc_electrical_engineer: 20,
  ldc_bim_manager: 20,
  ldc_document_controller: 20,
  planning_manager: 25,
  senior_planning_engineer: 25,
  planning_engineer: 25,
  client_planning_manager: 20,
  senior_client_planning_engineer: 20,
  client_planning_engineer: 20,
  pmc_planning_manager: 20,
  ldc_planning_manager: 20,
  senior_ldc_planning_engineer: 20,
  ldc_planning_engineer: 20,
  senior_resident_engineer: 20,
  resident_engineer: 20,
  senior_supervision_civil_engineer: 20,
  supervision_civil_engineer: 20,
  senior_supervision_mechanical_engineer: 20,
  supervision_mechanical_engineer: 20,
  senior_supervision_electrical_engineer: 20,
  supervision_electrical_engineer: 20,
  supervision_planning_manager: 20,
  senior_supervision_planning_engineer: 20,
  supervision_planning_engineer: 20,
  senior_supervision_qaqc_engineer: 20,
  supervision_qaqc_engineer: 20,
  senior_supervision_sustainability_engineer: 20,
  supervision_sustainability_engineer: 20,
  civil_site_inspector: 20,
  mep_site_inspector: 20,
  supervision_hse_officer: 20,
  supervision_document_controller: 20,
  senior_sustainability_engineer: 25,
  sustainability_engineer: 25,
  senior_ldc_sustainability_engineer: 20,
  ldc_sustainability_engineer: 20,
  tp_design_manager: 20,
  senior_tp_structural_engineer: 20,
  cost_consultant_director: 20,
  cost_manager: 20,
  senior_quantity_surveyor: 20,
  quantity_surveyor: 20,
  cost_consultant_planning_manager: 20,
  senior_cost_consultant_planning_engineer: 20,
  cost_consultant_planning_engineer: 20,
  cost_consultant_document_controller: 20,
  sub_project_director: 10,
  sub_project_manager: 10,
  sub_construction_manager: 10,
  sub_planning_manager: 10,
  sub_senior_planning_engineer: 10,
  sub_planning_engineer: 10,
  sub_senior_project_engineer: 10,
  sub_project_engineer: 10,
  sub_senior_noc_engineer: 10,
  sub_noc_engineer: 10,
  sub_senior_architect: 10,
  sub_architect: 10,
  sub_architectural_draftsman: 10,
  sub_architectural_bim_modeler: 10,
  sub_senior_civil_engineer: 10,
  sub_civil_engineer: 10,
  sub_senior_structural_engineer: 10,
  sub_structural_engineer: 10,
  sub_senior_geotechnical_engineer: 10,
  sub_geotechnical_engineer: 10,
  sub_land_surveyor: 10,
  sub_civil_bim_coordinator: 10,
  sub_civil_draftsman: 10,
  sub_civil_bim_modeler: 10,
  sub_senior_mechanical_engineer: 10,
  sub_mechanical_engineer: 10,
  sub_senior_electrical_engineer: 10,
  sub_electrical_engineer: 10,
  sub_senior_plumbing_engineer: 10,
  sub_plumbing_engineer: 10,
  sub_senior_fire_fighting_engineer: 10,
  sub_fire_fighting_engineer: 10,
  sub_mep_coordinator: 10,
  sub_mep_draftsman: 10,
  sub_mep_bim_modeler: 10,
  sub_technical_manager: 10,
  sub_bim_manager: 10,
  sub_bim_lead: 10,
  sub_bim_coordinator: 10,
  sub_senior_materials_engineer: 10,
  sub_materials_engineer: 10,
  sub_senior_sustainability_engineer: 10,
  sub_sustainability_engineer: 10,
  sub_qa_qc_manager: 10,
  sub_senior_qaqc_engineer: 10,
  sub_qaqc_engineer: 10,
  sub_qaqc_inspector: 10,
  sub_project_document_controller: 10,
  sub_project_admin: 10,
  sub_document_control_assistant: 10,
  supplier_account_manager: 10,
  senior_supplier_technical_engineer: 10,
  supplier_technical_engineer: 10,
  supplier_planning_manager: 10,
  senior_supplier_planning_engineer: 10,
  supplier_planning_engineer: 10,
  supplier_document_controller: 10,
  tc_manager: 10,
  senior_tc_mechanical_engineer: 10,
  tc_mechanical_engineer: 10,
  senior_tc_electrical_engineer: 10,
  tc_electrical_engineer: 10,
  tc_planning_manager: 10,
  senior_tc_planning_engineer: 10,
  tc_planning_engineer: 10,
  tc_document_controller: 10,
  lab_manager: 10,
  senior_lab_materials_engineer: 10,
  lab_materials_engineer: 10,
  lab_technician: 10,
  lab_planning_manager: 10,
  senior_lab_planning_engineer: 10,
  lab_planning_engineer: 10,
  lab_document_controller: 10,
  authority_inspector: 10,
  senior_authority_engineer: 10,
  authority_engineer: 10,
  hse_consultant_manager: 10,
  senior_hse_consultant_engineer: 10,
  hse_consultant_engineer: 10,
  hse_consultant_officer: 10,
  hse_consultant_planning_manager: 10,
  senior_hse_consultant_planning_engineer: 10,
  hse_consultant_planning_engineer: 10,
  hse_consultant_document_controller: 10,
  fm_manager: 10,
  senior_fm_maintenance_engineer: 10,
  fm_maintenance_engineer: 10,
  fm_planning_manager: 10,
  senior_fm_planning_engineer: 10,
  fm_planning_engineer: 10,
  fm_document_controller: 10,
};

// ── Organizational categories (owner's RBAC sprint) ─────────────────────────
//
// A second, coarser classification layered on top of CompanyRole: "which of
// the owner's 6 organizational categories does this company-wide title
// belong to" (ORG_TITLES below documents the full 24-title chart those
// categories come from). Checked by OrgCategoryPermissionService
// (apps/api/src/common/authorization/org-category-permission.service.ts)
// against a declarative module x category permission matrix; see
// CATEGORY_PERMISSION_MATRIX in org-permission.types.ts.
//
// 'engineering_manager' is its own category, not a member of 'management',
// because its access profile is categorically different (full C/V/E/A/X
// everywhere) rather than a variation on Management's (mostly view-only);
// modeling it as a distinct category lets the permission matrix stay a
// plain per-category lookup table with no special-cased boolean bolted on.
//
// 'view_only' covers company-wide titles the org chart doesn't place in any
// of the 6 real categories at all (today: client_representative, which is
// also the signup default; see SELF_REQUESTABLE_COMPANY_ROLES): view
// access everywhere in the matrix, never create/edit/approve/close.
//
// Subcontractor/"External" (org chart category 6) is deliberately NOT a
// member of this enum: unlike the other 5 categories, it's inherently
// project-scoped, not company-wide (see ProjectRole's own 'subcontractor'
// value and its header comment): a user could in principle hold any
// CompanyRole/OrgCategory and separately be a 'subcontractor' project member
// on one specific project they were invited to. It stays on that existing,
// separate axis; OrgCategoryPermissionService checks ProjectRole directly
// for it rather than folding it in here.
export const ORG_CATEGORIES = [
  'management',
  'engineering_manager',
  'construction_team',
  'engineering_team',
  'qaqc_team',
  'document_control',
  'view_only',
  // Outside consultants who review and sign off (PMC; also the lead design
  // and supervision consultants): view everything, approve RFIs and document
  // approvals, never create or edit the contractor's records.
  'consultant_reviewer',
  // Subcontractor staff: RFIs (own company's), close NCR/SORs addressed to
  // their company; never confirm. Enforced with SubcontractorRfiAccessGuard.
  'subcontractor',
] as const;

export type OrgCategory = typeof ORG_CATEGORIES[number];

// CompanyRole -> OrgCategory. Every current and new CompanyRole value is
// listed explicitly (no fallthrough default) so adding a future CompanyRole
// value without updating this map is a compile error, not a silent gap.
//
// Reconciliation notes for values with no exact title match in the owner's
// org chart (flagged explicitly rather than guessed silently, per the
// owner's own sprint instructions; see this sprint's session report for
// the full writeup):
//  - commercial_manager, consultant, company_admin: no corresponding title
//    anywhere in the chart -> mapped to 'management' (owner's decision:
//    "map conservatively").
//  - technical_director: no exact title match either, but "Technical
//    Manager" (org chart 3.1) is a close real-world synonym and sits under
//    Engineering Team -> mapped there rather than folded into 'management'.
//  - client_representative: no match anywhere, and is the signup default
//    for every new self-registered user -> 'view_only' (owner's decision).
export const COMPANY_ROLE_TO_ORG_CATEGORY: Record<CompanyRole, OrgCategory> = {
  super_admin: 'management', // moot in practice: super_admin bypasses the category matrix entirely, see OrgCategoryPermissionService
  company_admin: 'management',
  technical_director: 'engineering_team',
  engineering_manager: 'engineering_manager',
  bim_manager: 'engineering_team',
  project_manager: 'construction_team',
  construction_manager: 'construction_team',
  qa_qc_manager: 'qaqc_team',
  commercial_manager: 'management',
  consultant: 'management',
  client_representative: 'view_only',
  project_engineer: 'construction_team',
  chairman: 'management',
  general_manager: 'management',
  operations_manager: 'management',
  project_document_controller: 'document_control',
  document_control_assistant: 'document_control',
  engineering_team_member: 'engineering_team',
  qaqc_team_member: 'qaqc_team',
  project_director: 'construction_team',
  architect: 'engineering_team',
  architectural_draftsman: 'engineering_team',
  architectural_bim_modeler: 'engineering_team',
  civil_engineer: 'engineering_team',
  structural_engineer: 'engineering_team',
  geotechnical_engineer: 'engineering_team',
  land_surveyor: 'engineering_team',
  civil_draftsman: 'engineering_team',
  civil_bim_modeler: 'engineering_team',
  mechanical_engineer: 'engineering_team',
  electrical_engineer: 'engineering_team',
  plumbing_engineer: 'engineering_team',
  fire_fighting_engineer: 'engineering_team',
  mep_coordinator: 'engineering_team',
  mep_draftsman: 'engineering_team',
  mep_bim_modeler: 'engineering_team',
  technical_manager: 'engineering_team',
  bim_coordinator: 'engineering_team',
  technical_coordinator: 'engineering_team',
  architectural_bim_coordinator: 'engineering_team',
  mechanical_engineer_general: 'engineering_team',
  senior_mechanical_engineer_general: 'engineering_team',
  materials_engineer: 'engineering_team',
  qaqc_engineer: 'qaqc_team',
  qaqc_inspector: 'qaqc_team',
  civil_operations_manager: 'management',
  mep_operations_manager: 'management',
  mep_general_manager: 'management',
  it_manager: 'management',
  civil_bim_coordinator: 'engineering_team',
  bim_lead: 'engineering_team',
  project_admin: 'document_control',
  noc_engineer: 'construction_team',
  senior_architect: 'engineering_team',
  senior_civil_engineer: 'engineering_team',
  senior_structural_engineer: 'engineering_team',
  senior_geotechnical_engineer: 'engineering_team',
  senior_mechanical_engineer: 'engineering_team',
  senior_electrical_engineer: 'engineering_team',
  senior_plumbing_engineer: 'engineering_team',
  senior_fire_fighting_engineer: 'engineering_team',
  senior_materials_engineer: 'engineering_team',
  senior_project_engineer: 'construction_team',
  senior_qaqc_engineer: 'qaqc_team',
  senior_noc_engineer: 'construction_team',
  client_project_director: 'management',
  client_project_manager: 'management',
  development_manager: 'view_only',
  senior_client_civil_engineer: 'view_only',
  client_civil_engineer: 'view_only',
  senior_client_mep_engineer: 'view_only',
  client_mep_engineer: 'view_only',
  client_contracts_manager: 'view_only',
  client_document_controller: 'view_only',
  client_facility_manager: 'view_only',
  pmc_project_director: 'consultant_reviewer',
  pmc_project_manager: 'consultant_reviewer',
  senior_pmc_civil_engineer: 'consultant_reviewer',
  pmc_civil_engineer: 'consultant_reviewer',
  senior_pmc_mep_engineer: 'consultant_reviewer',
  pmc_mep_engineer: 'consultant_reviewer',
  senior_pmc_planning_engineer: 'consultant_reviewer',
  pmc_planning_engineer: 'consultant_reviewer',
  senior_pmc_qaqc_engineer: 'consultant_reviewer',
  pmc_qaqc_engineer: 'consultant_reviewer',
  pmc_cost_manager: 'consultant_reviewer',
  pmc_contracts_manager: 'consultant_reviewer',
  pmc_hse_manager: 'consultant_reviewer',
  pmc_document_controller: 'view_only',
  ldc_design_director: 'consultant_reviewer',
  ldc_design_manager: 'consultant_reviewer',
  senior_ldc_architect: 'consultant_reviewer',
  ldc_architect: 'consultant_reviewer',
  senior_ldc_structural_engineer: 'consultant_reviewer',
  ldc_structural_engineer: 'consultant_reviewer',
  senior_ldc_mechanical_engineer: 'consultant_reviewer',
  ldc_mechanical_engineer: 'consultant_reviewer',
  senior_ldc_electrical_engineer: 'consultant_reviewer',
  ldc_electrical_engineer: 'consultant_reviewer',
  ldc_bim_manager: 'consultant_reviewer',
  ldc_document_controller: 'view_only',
  planning_manager: 'construction_team',
  senior_planning_engineer: 'construction_team',
  planning_engineer: 'construction_team',
  client_planning_manager: 'view_only',
  senior_client_planning_engineer: 'view_only',
  client_planning_engineer: 'view_only',
  pmc_planning_manager: 'consultant_reviewer',
  ldc_planning_manager: 'consultant_reviewer',
  senior_ldc_planning_engineer: 'consultant_reviewer',
  ldc_planning_engineer: 'consultant_reviewer',
  senior_resident_engineer: 'consultant_reviewer',
  resident_engineer: 'consultant_reviewer',
  senior_supervision_civil_engineer: 'consultant_reviewer',
  supervision_civil_engineer: 'consultant_reviewer',
  senior_supervision_mechanical_engineer: 'consultant_reviewer',
  supervision_mechanical_engineer: 'consultant_reviewer',
  senior_supervision_electrical_engineer: 'consultant_reviewer',
  supervision_electrical_engineer: 'consultant_reviewer',
  supervision_planning_manager: 'consultant_reviewer',
  senior_supervision_planning_engineer: 'consultant_reviewer',
  supervision_planning_engineer: 'consultant_reviewer',
  senior_supervision_qaqc_engineer: 'consultant_reviewer',
  supervision_qaqc_engineer: 'consultant_reviewer',
  senior_supervision_sustainability_engineer: 'consultant_reviewer',
  supervision_sustainability_engineer: 'consultant_reviewer',
  civil_site_inspector: 'consultant_reviewer',
  mep_site_inspector: 'consultant_reviewer',
  supervision_hse_officer: 'consultant_reviewer',
  supervision_document_controller: 'view_only',
  senior_sustainability_engineer: 'engineering_team',
  sustainability_engineer: 'engineering_team',
  senior_ldc_sustainability_engineer: 'consultant_reviewer',
  ldc_sustainability_engineer: 'consultant_reviewer',
  tp_design_manager: 'consultant_reviewer',
  senior_tp_structural_engineer: 'consultant_reviewer',
  cost_consultant_director: 'view_only',
  cost_manager: 'view_only',
  senior_quantity_surveyor: 'view_only',
  quantity_surveyor: 'view_only',
  cost_consultant_planning_manager: 'view_only',
  senior_cost_consultant_planning_engineer: 'view_only',
  cost_consultant_planning_engineer: 'view_only',
  cost_consultant_document_controller: 'view_only',
  sub_project_director: 'subcontractor',
  sub_project_manager: 'subcontractor',
  sub_construction_manager: 'subcontractor',
  sub_planning_manager: 'subcontractor',
  sub_senior_planning_engineer: 'subcontractor',
  sub_planning_engineer: 'subcontractor',
  sub_senior_project_engineer: 'subcontractor',
  sub_project_engineer: 'subcontractor',
  sub_senior_noc_engineer: 'subcontractor',
  sub_noc_engineer: 'subcontractor',
  sub_senior_architect: 'subcontractor',
  sub_architect: 'subcontractor',
  sub_architectural_draftsman: 'subcontractor',
  sub_architectural_bim_modeler: 'subcontractor',
  sub_senior_civil_engineer: 'subcontractor',
  sub_civil_engineer: 'subcontractor',
  sub_senior_structural_engineer: 'subcontractor',
  sub_structural_engineer: 'subcontractor',
  sub_senior_geotechnical_engineer: 'subcontractor',
  sub_geotechnical_engineer: 'subcontractor',
  sub_land_surveyor: 'subcontractor',
  sub_civil_bim_coordinator: 'subcontractor',
  sub_civil_draftsman: 'subcontractor',
  sub_civil_bim_modeler: 'subcontractor',
  sub_senior_mechanical_engineer: 'subcontractor',
  sub_mechanical_engineer: 'subcontractor',
  sub_senior_electrical_engineer: 'subcontractor',
  sub_electrical_engineer: 'subcontractor',
  sub_senior_plumbing_engineer: 'subcontractor',
  sub_plumbing_engineer: 'subcontractor',
  sub_senior_fire_fighting_engineer: 'subcontractor',
  sub_fire_fighting_engineer: 'subcontractor',
  sub_mep_coordinator: 'subcontractor',
  sub_mep_draftsman: 'subcontractor',
  sub_mep_bim_modeler: 'subcontractor',
  sub_technical_manager: 'subcontractor',
  sub_bim_manager: 'subcontractor',
  sub_bim_lead: 'subcontractor',
  sub_bim_coordinator: 'subcontractor',
  sub_senior_materials_engineer: 'subcontractor',
  sub_materials_engineer: 'subcontractor',
  sub_senior_sustainability_engineer: 'subcontractor',
  sub_sustainability_engineer: 'subcontractor',
  sub_qa_qc_manager: 'subcontractor',
  sub_senior_qaqc_engineer: 'subcontractor',
  sub_qaqc_engineer: 'subcontractor',
  sub_qaqc_inspector: 'subcontractor',
  sub_project_document_controller: 'subcontractor',
  sub_project_admin: 'subcontractor',
  sub_document_control_assistant: 'subcontractor',
  supplier_account_manager: 'view_only',
  senior_supplier_technical_engineer: 'view_only',
  supplier_technical_engineer: 'view_only',
  supplier_planning_manager: 'view_only',
  senior_supplier_planning_engineer: 'view_only',
  supplier_planning_engineer: 'view_only',
  supplier_document_controller: 'view_only',
  tc_manager: 'view_only',
  senior_tc_mechanical_engineer: 'view_only',
  tc_mechanical_engineer: 'view_only',
  senior_tc_electrical_engineer: 'view_only',
  tc_electrical_engineer: 'view_only',
  tc_planning_manager: 'view_only',
  senior_tc_planning_engineer: 'view_only',
  tc_planning_engineer: 'view_only',
  tc_document_controller: 'view_only',
  lab_manager: 'view_only',
  senior_lab_materials_engineer: 'view_only',
  lab_materials_engineer: 'view_only',
  lab_technician: 'view_only',
  lab_planning_manager: 'view_only',
  senior_lab_planning_engineer: 'view_only',
  lab_planning_engineer: 'view_only',
  lab_document_controller: 'view_only',
  authority_inspector: 'view_only',
  senior_authority_engineer: 'view_only',
  authority_engineer: 'view_only',
  hse_consultant_manager: 'view_only',
  senior_hse_consultant_engineer: 'view_only',
  hse_consultant_engineer: 'view_only',
  hse_consultant_officer: 'view_only',
  hse_consultant_planning_manager: 'view_only',
  senior_hse_consultant_planning_engineer: 'view_only',
  hse_consultant_planning_engineer: 'view_only',
  hse_consultant_document_controller: 'view_only',
  fm_manager: 'view_only',
  senior_fm_maintenance_engineer: 'view_only',
  fm_maintenance_engineer: 'view_only',
  fm_planning_manager: 'view_only',
  senior_fm_planning_engineer: 'view_only',
  fm_planning_engineer: 'view_only',
  fm_document_controller: 'view_only',
};

// Defensive against a runtime value that isn't actually a valid CompanyRole;
// some existing call sites (e.g. IssuesService.isPermittedApprover())
// take a loosely-typed `userRole: string`, not CompanyRole, so a cast at
// the call site doesn't guarantee the lookup below will find a key. Falls
// back to the most restrictive category (view_only) rather than throwing
// or returning undefined, so an unrecognized role fails closed instead of
// crashing or silently granting access.
export function getOrgCategory(companyRole: CompanyRole): OrgCategory {
  return COMPANY_ROLE_TO_ORG_CATEGORY[companyRole] ?? 'view_only';
}

// Company roles that get the narrower "view only" restriction on Risk
// Register/Reports/Snagging-reads/BuildLens/BuildLens Captures/AI Assistant
// (owner's matrix section 7): deliberately NARROWER than
// COMPANY_ROLE_TO_ORG_CATEGORY['management'], which also includes
// company_admin/technical_director/commercial_manager/consultant: the
// owner's section 7 rule names only Chairman/General Manager/Operations
// Manager, not the whole Management category, so those other roles keep
// their existing (unrestricted) access to this module set unchanged.
export const SECTION_7_VIEW_ONLY_COMPANY_ROLES: readonly CompanyRole[] = [
  'chairman',
  'general_manager',
  'operations_manager',
  'mep_general_manager',
  'civil_operations_manager',
  'mep_operations_manager',
];

// Reference list of the owner's full 24-title organizational chart, grouped
// by the 6 categories it defines. NOT an enforced type; this sprint
// enforces permissions at the ORG_CATEGORIES level only (see that type's own
// comment). Titles already backed by their own CompanyRole value are noted;
// the rest are documented here as a future extension point for per-title
// permission granularity, deliberately not built this sprint.
export const ORG_TITLES: Record<OrgCategory | 'external', readonly string[]> = {
  subcontractor: [],
  consultant_reviewer: [],
  management: ['Chairman', 'General Manager', 'Operations Manager'],
  engineering_manager: ['Engineering Manager'],
  construction_team: ['Project Director', 'Project Manager', 'Construction Manager', 'Project Engineer'],
  engineering_team: [
    'Technical Manager', 'Architect', 'Structural Engineer', 'Mechanical Engineer',
    'Electrical Engineer', 'Draftsman', 'BIM Coordinator', 'BIM Modeler', 'Materials Engineer',
  ],
  qaqc_team: ['QAQC Manager', 'QAQC Engineer', 'QAQC Inspector'],
  document_control: ['Project Document Controller', 'Document Control Assistant'],
  view_only: [],
  external: ['Subcontractor (guest account)'],
};

export const PROJECT_ROLE_WEIGHT: Record<ProjectRole, number> = {
  project_lead: 100,
  site_engineer: 70,
  surveyor: 65,
  document_controller: 60,
  capture_operator: 40,
  viewer: 10,
  // Below viewer: this number only matters for @Roles()-style minimum-
  // weight gates elsewhere; the actual restriction (RFI module only,
  // ownership-scoped writes) is enforced separately by
  // SubcontractorRfiAccessGuard, not by this number, same convention as
  // project_engineer's COMPANY_ROLE_WEIGHT entry above.
  subcontractor: 5,
};

// A specific, named capability a super_admin can grant to a company_admin on
// one specific project (see project_permission_grants). Unlike CompanyRole,
// this is not a hierarchy; each permission is independently granted, and
// holding one implies nothing about the others. super_admin bypasses these
// checks everywhere; a project's own project_lead has them by default on
// their own project without needing a grant.
export const PROJECT_PERMISSIONS = [
  'manage_team',
  'manage_issues',
  'manage_project_records',
  'manage_rfis',
  // Narrower than manage_rfis: only the PMC/client review-and-approval step
  // (submit-for-review, decide-review), not answering or closing an RFI
  // directly. manage_rfis still covers this transition too; this is an
  // additional, more restricted grant an admin can hand to a pure reviewer,
  // not a replacement.
  'approve_rfis',
  // Segregation-of-duties counterpart for snag items: only the
  // fixed -> verified sign-off step, not marking a snag fixed, editing it,
  // or anything else manage_project_records already covers. Additive, same
  // as approve_rfis; manage_project_records still verifies too, so
  // nobody who can verify today loses that; this just lets an admin also
  // grant *only* the verification step to someone who shouldn't also be
  // able to mark their own fix as fixed in the first place.
  'verify_snag_items',
  // Much narrower than manage_project_records: lets its holder attach
  // supporting files to an RFI they raised themselves, without the full
  // manage_project_records grant (edit/delete any RFI, drawing-update
  // marks, etc.). The 'subcontractor' project role (see PROJECT_ROLES)
  // holds this automatically on its own project; no manual grant needed,
  // see ProjectAuthorizationService.hasProjectPermission(). Can still be
  // granted explicitly to anyone else the same way as any other permission.
  // SubcontractorRfiAccessGuard enforces the "their own RFI only"
  // ownership check this permission alone doesn't express.
  'raise_rfis',
] as const;

export type ProjectPermission = typeof PROJECT_PERMISSIONS[number];

// ── USER TYPES ────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  companyId: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  fullName: string; // computed: firstName + lastName
  phone?: string;
  avatarUrl?: string;
  companyRole: CompanyRole;
  isActive: boolean;
  lastLoginAt?: string;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface UserPreferences {
  theme?: 'light' | 'dark' | 'system';
  language?: string;
  timezone?: string;
  notificationsEnabled?: boolean;
  defaultProjectId?: string;
}

/**
 * One person in GET /projects/:id/members or /assignable-members. `role` is
 * the project role, or for an assignable person with no membership row their
 * company role (so it is a plain string).
 */
export interface ProjectMember {
  userId: string;
  role: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  /** The person's company-wide position. */
  companyRole?: string;
  avatarUrl?: string | null;
  /** Present on /members rows (the project_members row), not on /assignable-members. */
  id?: string;
  joinedAt?: string;
}

// ── AUTH TYPES ────────────────────────────────────────────────────────────────

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds
}

export interface JwtPayload {
  sub: string;        // user id
  email: string;
  companyId: string;
  companyRole: CompanyRole;
  firstName: string;
  lastName: string;
  // True while requested_company_role is still set (self-selected role
  // awaiting admin approval): PendingApprovalGuard blocks everything
  // except @AllowPending() routes while this is true.
  pendingApproval: boolean;
  iat?: number;
  exp?: number;
}

// What gets attached to every request by the JWT guard
export interface AuthenticatedUser {
  id: string;
  email: string;
  companyId: string;
  companyRole: CompanyRole;
  firstName: string;
  lastName: string;
  pendingApproval: boolean;
  // Phase 4F onboarding: optional and absent from the JWT payload itself
  // (not worth the token bloat/staleness): only ever set from a fresh DB
  // read (login/accept-invitation/self-signup), never derived from the
  // token on its own.
  onboardingCompleted?: boolean;
}

/**
 * Who is acting, as a service method receives it from a controller: pass the
 * signed-in user (or this slice of it) as one argument rather than as
 * separate id, company and role parameters.
 */
export type Actor = Pick<AuthenticatedUser, 'id' | 'companyId' | 'companyRole'>;

/** POST /auth/login response body. */
export interface LoginResult {
  tokens: AuthTokens;
  user: AuthenticatedUser;
}

export interface LoginDto {
  email: string;
  password: string;
}

export interface RegisterDto {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  invitationToken: string; // all registrations are invitation-only
}

// ── Sign-up / role picker groups ────────────────────────────────────────────
// What people see as "Team" when choosing their position. Mostly the org
// categories, except the Engineering Team, which is split by discipline so
// everyone picks their real job (owner's decision). Display only: access
// still comes from COMPANY_ROLE_TO_ORG_CATEGORY. Order within each group is
// the order shown. Retired roles are in no group.
export const COMPANY_ROLE_PICKER_GROUPS: readonly { id: string; label: string; roles: readonly CompanyRole[] }[] = [
  { id: 'management', label: 'Management', roles: ['chairman', 'general_manager', 'mep_general_manager', 'civil_operations_manager', 'mep_operations_manager', 'company_admin', 'it_manager', 'commercial_manager', 'super_admin'] },
  { id: 'engineering_manager', label: 'Engineering Management', roles: ['engineering_manager'] },
  { id: 'construction_team', label: 'Construction Team', roles: ['project_director', 'project_manager', 'construction_manager', 'planning_manager', 'senior_planning_engineer', 'planning_engineer', 'senior_project_engineer', 'project_engineer', 'senior_noc_engineer', 'noc_engineer'] },
  { id: 'eng_architecture', label: 'Engineering – Architecture', roles: ['senior_architect', 'architect', 'architectural_draftsman'] },
  { id: 'eng_civil', label: 'Engineering – Civil & Structural', roles: ['senior_civil_engineer', 'civil_engineer', 'senior_structural_engineer', 'structural_engineer', 'senior_geotechnical_engineer', 'geotechnical_engineer', 'land_surveyor', 'civil_draftsman'] },
  { id: 'eng_mep', label: 'Engineering – MEP', roles: ['senior_mechanical_engineer', 'mechanical_engineer', 'senior_mechanical_engineer_general', 'mechanical_engineer_general', 'senior_electrical_engineer', 'electrical_engineer', 'senior_plumbing_engineer', 'plumbing_engineer', 'senior_fire_fighting_engineer', 'fire_fighting_engineer', 'mep_coordinator', 'mep_draftsman'] },
  { id: 'eng_bim', label: 'Engineering – BIM & Technical', roles: ['technical_manager', 'technical_coordinator', 'bim_manager', 'bim_lead', 'bim_coordinator', 'civil_bim_coordinator', 'architectural_bim_coordinator', 'architectural_bim_modeler', 'civil_bim_modeler', 'mep_bim_modeler', 'senior_materials_engineer', 'materials_engineer', 'senior_sustainability_engineer', 'sustainability_engineer'] },
  { id: 'qaqc_team', label: 'QA/QC Team', roles: ['qa_qc_manager', 'senior_qaqc_engineer', 'qaqc_engineer', 'qaqc_inspector'] },
  { id: 'document_control', label: 'Document Control', roles: ['project_document_controller', 'project_admin', 'document_control_assistant'] },
  { id: 'view_only', label: 'Client / Employer', roles: ['client_project_director', 'client_project_manager', 'development_manager', 'client_planning_manager', 'senior_client_planning_engineer', 'client_planning_engineer', 'client_representative', 'senior_client_civil_engineer', 'client_civil_engineer', 'senior_client_mep_engineer', 'client_mep_engineer', 'client_contracts_manager', 'client_document_controller', 'client_facility_manager'] },
  { id: 'pmc', label: 'PMC (Project Management Consultant)', roles: ['pmc_project_director', 'pmc_project_manager', 'senior_pmc_civil_engineer', 'pmc_civil_engineer', 'senior_pmc_mep_engineer', 'pmc_mep_engineer', 'pmc_planning_manager', 'senior_pmc_planning_engineer', 'pmc_planning_engineer', 'senior_pmc_qaqc_engineer', 'pmc_qaqc_engineer', 'pmc_cost_manager', 'pmc_contracts_manager', 'pmc_hse_manager', 'pmc_document_controller'] },
  { id: 'ldc', label: 'Lead Design Consultant', roles: ['ldc_design_director', 'ldc_design_manager', 'senior_ldc_architect', 'ldc_architect', 'senior_ldc_structural_engineer', 'ldc_structural_engineer', 'senior_ldc_mechanical_engineer', 'ldc_mechanical_engineer', 'senior_ldc_electrical_engineer', 'ldc_electrical_engineer', 'ldc_planning_manager', 'senior_ldc_planning_engineer', 'ldc_planning_engineer', 'senior_ldc_sustainability_engineer', 'ldc_sustainability_engineer', 'ldc_bim_manager', 'ldc_document_controller'] },
  { id: 'supervision', label: 'Engineer / Supervision Consultant', roles: ['senior_resident_engineer', 'resident_engineer', 'senior_supervision_civil_engineer', 'supervision_civil_engineer', 'senior_supervision_mechanical_engineer', 'supervision_mechanical_engineer', 'senior_supervision_electrical_engineer', 'supervision_electrical_engineer', 'supervision_planning_manager', 'senior_supervision_planning_engineer', 'supervision_planning_engineer', 'senior_supervision_qaqc_engineer', 'supervision_qaqc_engineer', 'senior_supervision_sustainability_engineer', 'supervision_sustainability_engineer', 'civil_site_inspector', 'mep_site_inspector', 'supervision_hse_officer', 'supervision_document_controller'] },
  { id: 'structural_checker', label: 'Third-Party Structural Checker', roles: ['tp_design_manager', 'senior_tp_structural_engineer'] },
  { id: 'cost_consultant', label: 'Cost Consultant / Quantity Surveyor', roles: ['cost_consultant_director', 'cost_manager', 'senior_quantity_surveyor', 'quantity_surveyor', 'cost_consultant_planning_manager', 'senior_cost_consultant_planning_engineer', 'cost_consultant_planning_engineer', 'cost_consultant_document_controller'] },
  { id: 'sub_construction', label: 'Subcontractor – Construction', roles: ['sub_project_director', 'sub_project_manager', 'sub_construction_manager', 'sub_planning_manager', 'sub_senior_planning_engineer', 'sub_planning_engineer', 'sub_senior_project_engineer', 'sub_project_engineer', 'sub_senior_noc_engineer', 'sub_noc_engineer'] },
  { id: 'sub_architecture', label: 'Subcontractor – Architecture', roles: ['sub_senior_architect', 'sub_architect', 'sub_architectural_draftsman'] },
  { id: 'sub_civil', label: 'Subcontractor – Civil & Structural', roles: ['sub_senior_civil_engineer', 'sub_civil_engineer', 'sub_senior_structural_engineer', 'sub_structural_engineer', 'sub_senior_geotechnical_engineer', 'sub_geotechnical_engineer', 'sub_land_surveyor', 'sub_civil_draftsman'] },
  { id: 'sub_mep', label: 'Subcontractor – MEP', roles: ['sub_senior_mechanical_engineer', 'sub_mechanical_engineer', 'sub_senior_electrical_engineer', 'sub_electrical_engineer', 'sub_senior_plumbing_engineer', 'sub_plumbing_engineer', 'sub_senior_fire_fighting_engineer', 'sub_fire_fighting_engineer', 'sub_mep_coordinator', 'sub_mep_draftsman'] },
  { id: 'sub_bim', label: 'Subcontractor – BIM & Technical', roles: ['sub_technical_manager', 'sub_bim_manager', 'sub_bim_lead', 'sub_bim_coordinator', 'sub_civil_bim_coordinator', 'sub_architectural_bim_modeler', 'sub_civil_bim_modeler', 'sub_mep_bim_modeler', 'sub_senior_materials_engineer', 'sub_materials_engineer', 'sub_senior_sustainability_engineer', 'sub_sustainability_engineer'] },
  { id: 'sub_qaqc', label: 'Subcontractor – QA/QC', roles: ['sub_qa_qc_manager', 'sub_senior_qaqc_engineer', 'sub_qaqc_engineer', 'sub_qaqc_inspector'] },
  { id: 'sub_document_control', label: 'Subcontractor – Document Control', roles: ['sub_project_document_controller', 'sub_project_admin', 'sub_document_control_assistant'] },
];

export function pickerGroupOf(role: CompanyRole): string | undefined {
  return COMPANY_ROLE_PICKER_GROUPS.find((g) => g.roles.includes(role))?.id;
}

// Every party (company) that works on a project must offer a Planning
// Manager and a Planning Engineer with its Sr. grade (owner's rule). Each new
// party's picker group id goes here; a test checks the rule for all of them.
// Not listed on purpose: the Third-Party Structural Checker, which the owner
// limited to a Design Manager and a Sr. Structural Engineer.
export const PARTY_PICKER_GROUP_IDS = ['construction_team', 'view_only', 'pmc', 'ldc', 'supervision', 'cost_consultant', 'sub_construction'] as const;

// Every subcontractor title (company role in the 'subcontractor' category).
export const SUBCONTRACTOR_COMPANY_ROLES: readonly CompanyRole[] = COMPANY_ROLES.filter(
  (r) => COMPANY_ROLE_TO_ORG_CATEGORY[r] === 'subcontractor',
);

/**
 * Task delegation: Draftsmen and BIM Modelers (every discipline, contractor or subcontractor side) receive tasks but
 * cannot assign them to other people. Every other position can.
 */
export function canDelegateTasks(role: string | null | undefined): boolean {
  if (!role) return false;
  return !/(draftsman|modeler)$/.test(role);
}
