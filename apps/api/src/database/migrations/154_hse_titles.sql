-- The main contractor's own HSE titles (AMNEX). Additive enum values only.
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_manager';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_hse_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_engineer';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'hse_officer';
