-- Migration 096: a Sr. grade for every engineering title (owner's rule:
-- engineers always come in a normal and a senior grade, e.g. Electrical
-- Engineer and Sr. Electrical Engineer). Same team and access as the base
-- title. Additive, same ALTER TYPE ... ADD VALUE pattern as 093-095.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_architect';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_civil_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_structural_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_geotechnical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_plumbing_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_fire_fighting_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_materials_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_project_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_qaqc_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_noc_engineer';
