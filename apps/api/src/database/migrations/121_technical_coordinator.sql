-- Migration 121: Technical Coordinator position (pilot day, 14 Dec 2026).
-- Additive and idempotent, same ALTER TYPE ... ADD VALUE pattern as migrations 093, 094 and 095.
-- Access mirrors BIM Coordinator (Engineering Team category, same weight); no existing row changes.

ALTER TYPE company_role_enum ADD VALUE IF NOT EXISTS 'technical_coordinator';
