-- Engineering positions requested in pilot round 1: Architectural BIM Coordinator and Mechanical Engineer
-- (General) with its Sr. grade (every engineer title has one). Additive: three new company_role_enum values (same pattern as 093-095, 121). No existing row changes; the
-- existing Mechanical (HVAC) Engineer and Plumbing & Drainage Engineer positions are untouched.
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'architectural_bim_coordinator';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'mechanical_engineer_general';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_mechanical_engineer_general';
