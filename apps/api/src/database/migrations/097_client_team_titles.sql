-- Migration 097: Client / Employer team titles (owner, Dec 2026). Client
-- Project Director and Client Project Manager: view plus final approval on
-- document approvals ('management' category); the rest view only. Additive,
-- same ALTER TYPE ... ADD VALUE pattern as 093-096.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_project_director';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_project_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'development_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_client_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_client_mep_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_mep_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_contracts_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_facility_manager';
