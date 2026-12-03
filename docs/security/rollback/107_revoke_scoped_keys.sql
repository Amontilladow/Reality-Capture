-- Run BEFORE rolling the application back to code that predates migration 107.
-- Scoped keys (project_access = 'scoped') would otherwise be read by old code as company-wide keys.
-- Revokes them (they can be re-issued after the roll-forward). Legacy keys are untouched. Needs owner approval.
UPDATE api_keys SET revoked_at = COALESCE(revoked_at, NOW()) WHERE project_access = 'scoped';
