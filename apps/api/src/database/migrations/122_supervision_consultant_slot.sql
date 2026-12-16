-- Supervision Consultant as a sixth named project organization (slot id 'supervision', which fits the existing
-- VARCHAR(20) columns). Additive: the four CHECK constraints that list the slots are re-created with the new value
-- included; no row changes, no column changes. Existing rows and the five existing slots are untouched.
ALTER TABLE project_organizations DROP CONSTRAINT IF EXISTS project_organizations_slot_check;
ALTER TABLE project_organizations ADD CONSTRAINT project_organizations_slot_check
  CHECK (slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision'));

ALTER TABLE project_organization_members DROP CONSTRAINT IF EXISTS project_organization_members_slot_check;
ALTER TABLE project_organization_members ADD CONSTRAINT project_organization_members_slot_check
  CHECK (slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision'));

ALTER TABLE rfis DROP CONSTRAINT IF EXISTS rfis_closed_as_organization_slot_check;
ALTER TABLE rfis ADD CONSTRAINT rfis_closed_as_organization_slot_check
  CHECK (closed_as_organization_slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision'));

ALTER TABLE rfis DROP CONSTRAINT IF EXISTS rfis_raised_by_organization_slot_check;
ALTER TABLE rfis ADD CONSTRAINT rfis_raised_by_organization_slot_check
  CHECK (raised_by_organization_slot IN ('client','pmc','ldc','main_contractor','subcontractor','supervision'));
