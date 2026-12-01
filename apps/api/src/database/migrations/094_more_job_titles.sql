-- ══════════════════════════════════════════════════════════════════════════
-- Migration 094: second batch of real job titles (owner, Dec 2026).
--
-- Operations Manager is split into Civil and MEP (the generic one is retired,
-- existing holders keep it as "(old title)"); adds MEP General Manager, IT
-- Manager, Civil BIM Coordinator, BIM Lead and Project Admin. Additive, same
-- ALTER TYPE ... ADD VALUE pattern as migrations 071 and 093.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'civil_operations_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mep_operations_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mep_general_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'it_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'civil_bim_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'bim_lead';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'project_admin';
