-- Migration 100: Planning Manager, Sr. Planning Engineer and Planning
-- Engineer for every party (owner's rule): main contractor, client, PMC
-- (adds its Planning Manager) and Lead Design Consultant. Additive, same
-- ALTER TYPE ... ADD VALUE pattern as 093-099.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_client_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'client_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'pmc_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_ldc_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_planning_engineer';
