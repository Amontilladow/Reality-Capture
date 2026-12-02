-- Migration 099: Lead Design Consultant titles (owner, Dec 2026). Access
-- comes from the 'consultant_reviewer' org category (code, not database);
-- the LDC Document Controller is view only. Additive, same ALTER TYPE ...
-- ADD VALUE pattern as 093-098.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_design_director';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_design_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_ldc_architect';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_architect';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_ldc_structural_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_structural_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_ldc_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_mechanical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_ldc_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_electrical_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_bim_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'ldc_document_controller';
