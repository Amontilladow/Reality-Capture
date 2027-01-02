-- The main contractor's own quantity surveyor titles (owner, 2 Jan 2027). Additive enum values only.
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'project_quantity_surveyor';
ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'senior_project_quantity_surveyor';
