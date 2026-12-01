-- Migration 095: NOC / Stakeholder Engineer (main contractor, Construction
-- Team): handles authority and stakeholder approvals (NOCs). Additive, same
-- ALTER TYPE ... ADD VALUE pattern as migrations 093 and 094.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'noc_engineer';
