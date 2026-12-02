-- ══════════════════════════════════════════════════════════════════════════
-- Migration 093: real job titles as company roles (owner's decision, Dec 2026).
--
-- Everyone signs up with their actual job, grouped by discipline in the
-- picker (COMPANY_ROLE_PICKER_GROUPS in @engineeringos/types): Project
-- Director, architecture, civil & structural, MEP, BIM & technical, and
-- QA/QC titles. They replace the generic engineering_team_member /
-- qaqc_team_member, which the app no longer offers (RETIRED_COMPANY_ROLES);
-- anyone already holding one keeps it, shown as "(old title)", until an
-- admin picks the right title. Purely additive, same non-transactional
-- ALTER TYPE ... ADD VALUE pattern as migrations 063, 070 and 071.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'project_director';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'architect';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'architectural_draftsman';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'architectural_bim_modeler';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'structural_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'geotechnical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'land_surveyor';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'civil_draftsman';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'civil_bim_modeler';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'plumbing_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'fire_fighting_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mep_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mep_draftsman';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mep_bim_modeler';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'technical_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'bim_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'materials_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'qaqc_inspector';
