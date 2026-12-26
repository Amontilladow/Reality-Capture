// apps/api/src/config/app.config.ts
import { registerAs } from '@nestjs/config';
import { parseAllowedOrigins } from './allowed-origins';
import { requireStrongSecret } from './require-strong-secret';

// Staged-rollout switches fail at startup on an unrecognised value. A typo such
// as PROJECT_ACCESS_MODE=enforced would otherwise fall back to a default and
// silently leave the intended protection off (or on). Unset keeps the default.
export function rolloutMode<T extends string>(envVar: string, allowed: readonly T[], fallback: T): T {
  const raw = process.env[envVar];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim() as T;
  if (!allowed.includes(value)) {
    throw new Error(`${envVar} must be one of ${allowed.join(', ')} (got "${raw}").`);
  }
  return value;
}

export default registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  allowedOrigins: parseAllowedOrigins(),
  apiUrl: process.env.API_URL ?? 'http://localhost:3000',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',
  aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://localhost:8001',
  // Private apps/adm-gis-prep service (GIS Preparation module); same shared
  // internal secret as the AI service.
  gisPrepServiceUrl: process.env.GIS_PREP_SERVICE_URL ?? 'http://localhost:8002',
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET ?? '',
  // Project-level access policy (security remediation Phase 1); see
  // common/authorization/project-access.service.ts. off | log | enforce.
  projectAccessMode: rolloutMode('PROJECT_ACCESS_MODE', ['off', 'log', 'enforce'] as const, 'enforce'),
  // Privileged (all-projects) roles get a per-request database check of role and active
  // flag, independent of Redis. privileged | all (default) | off. See SessionFreshnessGuard.
  // Legacy (company-wide) API keys on project-level Public API routes. off | log (default) | enforce.
  apiKeyProjectScopeMode: rolloutMode('API_KEY_PROJECT_SCOPE_MODE', ['off', 'log', 'enforce'] as const, 'log'),
  sessionFreshnessDbCheck: rolloutMode('SESSION_FRESHNESS_DB_CHECK', ['privileged', 'all', 'off'] as const, 'all'),
  // Extra company roles (comma-separated) that may see every project.
  projectAccessExtraRoles: process.env.PROJECT_ACCESS_EXTRA_ALL_ROLES ?? '',
  // Used by CredentialEncryptionService (common/crypto/) to derive the
  // AES-256-GCM key for OAuth email-integration tokens and BYO AI provider
  // credentials. Required: the process refuses to start without a real,
  // sufficiently random value, so no token is ever encrypted with a fallback key.
  credentialEncryptionKey: requireStrongSecret('CREDENTIAL_ENCRYPTION_KEY'),
}));
