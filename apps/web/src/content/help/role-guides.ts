import type { CompanyRole } from '@engineeringos/types';

// Phase 4E: a short, curated set of already-written article slugs per
// company role; not a new filter over the whole library (most
// articles are open to "any project member" and curating by role would
// just reproduce the full list), but a hand-picked quick-start pointing
// at what that role's own, verified permissions actually let them do.
// Every slug here must exist in ALL_HELP_ARTICLES; checked by
// Phase 4I's link-integrity pass, same as relatedSlugs.
export const ROLE_GUIDE_SLUGS: Record<CompanyRole, string[]> = {
  super_admin: [
    'creating-a-project', 'inviting-users', 'managing-user-roles',
    'understanding-organization-access', 'archiving-a-project', 'sharing-a-progress-report',
  ],
  company_admin: [
    'creating-a-project', 'inviting-users', 'understanding-organization-access',
    'archiving-a-project', 'sharing-a-progress-report',
  ],
  // Retired role (replaced by engineering_manager); kept so the record stays complete.
  technical_director: [],
  engineering_manager: [
    'reviewing-and-closing-an-issue', 'inviting-users', 'creating-an-rfi',
    'responding-to-an-rfi', 'opening-reports',
  ],
  bim_manager: [
    'inviting-users', 'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  project_manager: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  construction_manager: [
    'understanding-site-role-restrictions', 'creating-an-issue', 'creating-a-pinpoint',
    'opening-a-floor-plan', 'creating-a-snag',
  ],
  qa_qc_manager: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
    'verifying-a-snag',
  ],
  commercial_manager: [
    'opening-reports', 'exporting-reports', 'understanding-transmittals', 'creating-a-transmittal',
  ],
  consultant: [
    'creating-an-rfi', 'opening-reports', 'asking-platform-related-questions',
  ],
  client_representative: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  project_engineer: [
    'understanding-site-role-restrictions', 'creating-an-issue', 'creating-a-pinpoint',
    'opening-a-floor-plan',
  ],
  // Org-category sprint additions (packages/types/src/user.types.ts);
  // reusing the closest existing role's set above rather than curating a
  // fresh one from scratch for each new title.
  chairman: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  general_manager: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  operations_manager: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  project_document_controller: [
    'understanding-transmittals', 'creating-a-transmittal', 'understanding-documents', 'uploading-a-document',
  ],
  document_control_assistant: [
    'understanding-transmittals', 'understanding-documents', 'uploading-a-document',
  ],
  engineering_team_member: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  qaqc_team_member: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  // Real job titles: same guides as the generic role each one replaces.
  project_director: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  architect: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  architectural_draftsman: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  architectural_bim_modeler: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  civil_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  structural_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  geotechnical_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  land_surveyor: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  civil_draftsman: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  civil_bim_modeler: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  mechanical_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  electrical_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  plumbing_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  fire_fighting_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  mep_coordinator: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  mep_draftsman: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  mep_bim_modeler: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  technical_manager: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  bim_coordinator: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  technical_coordinator: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  architectural_bim_coordinator: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  mechanical_engineer_general: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_mechanical_engineer_general: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  materials_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  qaqc_engineer: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  qaqc_inspector: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  civil_operations_manager: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  mep_operations_manager: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  mep_general_manager: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  it_manager: [
    'creating-an-rfi', 'opening-reports', 'asking-platform-related-questions',
  ],
  civil_bim_coordinator: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  bim_lead: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  project_admin: [
    'understanding-transmittals', 'understanding-documents', 'uploading-a-document',
  ],
  noc_engineer: [
    'understanding-site-role-restrictions', 'creating-an-issue', 'creating-a-pinpoint',
    'opening-a-floor-plan',
  ],
  senior_architect: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_civil_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_structural_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_geotechnical_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_mechanical_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_electrical_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_plumbing_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_fire_fighting_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_materials_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_project_engineer: [
    'understanding-site-role-restrictions', 'creating-an-issue', 'creating-a-pinpoint',
    'opening-a-floor-plan',
  ],
  senior_qaqc_engineer: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  senior_noc_engineer: [
    'understanding-site-role-restrictions', 'creating-an-issue', 'creating-a-pinpoint',
    'opening-a-floor-plan',
  ],
  client_project_director: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  client_project_manager: [
    'opening-reports', 'understanding-available-kpis', 'sharing-a-progress-report',
  ],
  development_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_client_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  client_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_client_mep_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  client_mep_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  client_contracts_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  client_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  client_facility_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_project_director: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_project_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_pmc_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_pmc_mep_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_mep_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_pmc_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_pmc_qaqc_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_qaqc_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_cost_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_contracts_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_hse_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_design_director: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_design_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_ldc_architect: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_architect: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_ldc_structural_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_structural_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_ldc_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_ldc_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_bim_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  planning_manager: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  senior_planning_engineer: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  planning_engineer: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  client_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_client_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  client_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  pmc_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_ldc_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_resident_engineer: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  resident_engineer: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  senior_supervision_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_supervision_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_supervision_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_supervision_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_supervision_qaqc_engineer: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  supervision_qaqc_engineer: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  senior_supervision_sustainability_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_sustainability_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  civil_site_inspector: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  mep_site_inspector: [
    'understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed',
  ],
  supervision_hse_officer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supervision_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_sustainability_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  sustainability_engineer: [
    'understanding-documents', 'uploading-a-document', 'opening-reports',
  ],
  senior_ldc_sustainability_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  ldc_sustainability_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tp_design_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_tp_structural_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  cost_consultant_director: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  cost_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_quantity_surveyor: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  quantity_surveyor: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_manager: [
    'creating-an-issue', 'understanding-qa-inspections', 'opening-a-floor-plan',
  ],
  senior_hse_engineer: [
    'creating-an-issue', 'understanding-qa-inspections', 'opening-a-floor-plan',
  ],
  hse_engineer: [
    'creating-an-issue', 'understanding-qa-inspections', 'opening-a-floor-plan',
  ],
  hse_officer: [
    'creating-an-issue', 'understanding-qa-inspections', 'opening-a-floor-plan',
  ],
  project_quantity_surveyor: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  senior_project_quantity_surveyor: [
    'inviting-users', 'creating-an-rfi', 'opening-reports',
    'understanding-the-project-dashboard', 'creating-a-transmittal',
  ],
  cost_consultant_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_cost_consultant_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  cost_consultant_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  cost_consultant_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_project_director: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_project_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_construction_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_project_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_project_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_noc_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_noc_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_architect: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_architect: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_architectural_draftsman: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_architectural_bim_modeler: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_civil_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_structural_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_structural_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_geotechnical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_geotechnical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_land_surveyor: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_civil_bim_coordinator: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_civil_draftsman: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_civil_bim_modeler: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_plumbing_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_plumbing_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_fire_fighting_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_fire_fighting_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_mep_coordinator: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_mep_draftsman: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_mep_bim_modeler: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_technical_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_bim_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_bim_lead: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_bim_coordinator: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_materials_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_materials_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_sustainability_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_sustainability_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_qa_qc_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_senior_qaqc_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_qaqc_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_qaqc_inspector: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_project_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_project_admin: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  sub_document_control_assistant: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supplier_account_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_supplier_technical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supplier_technical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supplier_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_supplier_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supplier_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  supplier_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tc_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_tc_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tc_mechanical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_tc_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tc_electrical_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tc_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_tc_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tc_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  tc_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  lab_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_lab_materials_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  lab_materials_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  lab_technician: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  lab_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_lab_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  lab_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  lab_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  authority_inspector: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_authority_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  authority_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_consultant_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_hse_consultant_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_consultant_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_consultant_officer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_consultant_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_hse_consultant_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_consultant_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  hse_consultant_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  fm_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_fm_maintenance_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  fm_maintenance_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  fm_planning_manager: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  senior_fm_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  fm_planning_engineer: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
  fm_document_controller: [
    'opening-reports', 'opening-the-progress-report', 'asking-platform-related-questions',
  ],
};
