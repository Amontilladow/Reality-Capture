-- Migration 102: Third-Party Structural Checker (owner, Dec 2026): Third-
-- Party Design Manager and Sr. Third-Party Structural Engineer, with
-- 'consultant_reviewer' access (code, not database). Additive.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'tp_design_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_tp_structural_engineer';
