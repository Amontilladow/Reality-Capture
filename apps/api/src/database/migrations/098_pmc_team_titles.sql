-- Migration 098: PMC (Project Management Consultant) titles (owner, Dec 2026).
-- Access comes from the new 'consultant_reviewer' org category (view
-- everything, approve RFIs and document approvals, no create/edit), defined
-- in code (CATEGORY_PERMISSION_MATRIX), not in the database; the PMC Document
-- Controller is view only. Additive, same ALTER TYPE ... ADD VALUE pattern
-- as 093-097.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_project_director';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_project_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_pmc_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_pmc_mep_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_mep_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_pmc_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_pmc_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_cost_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_contracts_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_hse_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_document_controller';
