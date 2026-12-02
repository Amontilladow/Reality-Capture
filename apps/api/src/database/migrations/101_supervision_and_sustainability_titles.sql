-- Migration 101: Engineer / Supervision Consultant titles, and Sustainability
-- / Environmental Engineers for the main contractor and LDC (owner, Dec
-- 2026). Access comes from code (org categories and qaqc-roles.ts), not the
-- database. Additive, same ALTER TYPE ... ADD VALUE pattern as 093-100.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_resident_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'resident_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supervision_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supervision_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supervision_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supervision_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supervision_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_supervision_sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'civil_site_inspector';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mep_site_inspector';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_hse_officer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'supervision_document_controller';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_ldc_sustainability_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_sustainability_engineer';
