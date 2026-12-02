-- Migration 103: Cost Consultant / Quantity Surveyor titles (owner, Dec
-- 2026), all view only. Additive.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'cost_consultant_director';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'cost_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_quantity_surveyor';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'quantity_surveyor';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'cost_consultant_planning_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_cost_consultant_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'cost_consultant_planning_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'cost_consultant_document_controller';
