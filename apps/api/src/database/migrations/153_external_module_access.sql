-- Module access per outside company on a project, and a Cost Consultant slot. Additive; NULL means the defaults apply.
ALTER TABLE project_organizations ADD COLUMN IF NOT EXISTS module_access JSONB;

ALTER TABLE project_organizations DROP CONSTRAINT IF EXISTS project_organizations_slot_check;
ALTER TABLE project_organizations ADD CONSTRAINT project_organizations_slot_check
  CHECK (slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision','cost_consultant'));

ALTER TABLE project_organization_members DROP CONSTRAINT IF EXISTS project_organization_members_slot_check;
ALTER TABLE project_organization_members ADD CONSTRAINT project_organization_members_slot_check
  CHECK (slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision','cost_consultant'));

ALTER TABLE rfis DROP CONSTRAINT IF EXISTS rfis_closed_as_organization_slot_check;
ALTER TABLE rfis ADD CONSTRAINT rfis_closed_as_organization_slot_check
  CHECK (closed_as_organization_slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision','cost_consultant'));

ALTER TABLE rfis DROP CONSTRAINT IF EXISTS rfis_raised_by_organization_slot_check;
ALTER TABLE rfis ADD CONSTRAINT rfis_raised_by_organization_slot_check
  CHECK (raised_by_organization_slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision','cost_consultant'));
