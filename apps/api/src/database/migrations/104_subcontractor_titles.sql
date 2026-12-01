-- Migration 104: subcontractor staff titles (owner, Dec 2026): the main
-- contractor's positions (except company management), prefixed
-- 'Subcontractor'. Access comes from the 'subcontractor' org category and
-- SubcontractorRfiAccessGuard (code, not database). Additive.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_project_director';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_project_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_construction_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_project_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_project_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_noc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_noc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_architect';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_architect';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_architectural_draftsman';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_architectural_bim_modeler';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_structural_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_structural_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_geotechnical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_geotechnical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_land_surveyor';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_civil_bim_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_civil_draftsman';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_civil_bim_modeler';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_plumbing_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_plumbing_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_fire_fighting_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_fire_fighting_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_mep_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_mep_draftsman';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_mep_bim_modeler';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_technical_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_bim_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_bim_lead';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_bim_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_materials_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_materials_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_qa_qc_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_senior_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_qaqc_inspector';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_project_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_project_admin';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sub_document_control_assistant';
