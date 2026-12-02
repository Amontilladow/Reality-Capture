-- Migration 105: titles for parties defined but not offered yet (owner, Dec
-- 2026): suppliers, T&C agent, third-party lab, authorities, HSE consultant,
-- facility management (DORMANT_COMPANY_ROLES). Additive.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supplier_account_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supplier_technical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supplier_technical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supplier_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supplier_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supplier_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supplier_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tc_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_tc_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tc_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_tc_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tc_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tc_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_tc_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tc_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tc_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'lab_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_lab_materials_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'lab_materials_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'lab_technician';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'lab_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_lab_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'lab_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'lab_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'authority_inspector';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_authority_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'authority_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_consultant_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_hse_consultant_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_consultant_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_consultant_officer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_consultant_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_hse_consultant_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_consultant_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_consultant_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'fm_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_fm_maintenance_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'fm_maintenance_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'fm_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_fm_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'fm_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'fm_document_controller';
