// apps/api/src/config/app.config.ts
import { registerAs } from '@nestjs/config';
import { parseAllowedOrigins } from './allowed-origins';

const MIN_SECRET_LENGTH = 32;

// Phase 6 security fix: mirrors jwt.config.ts's requireStrongSecret();
// fails the process at startup rather than letting CredentialEncryptionService
// silently fall back to its hardcoded 'dev-only-insecure-placeholder-key'
// string (committed in common/crypto/credential-encryption.service.ts) when
// this var is unset. That fallback previously let the app boot fine (just a
// warning log) while every OAuth token (Outlook/Gmail) and every BYO AI
// provider API key got encrypted with a key anyone with read access to this
// repo can derive; confirmed as a Critical finding by the Phase 6 audit,
// independently flagged by two separate reviews. CREDENTIAL_ENCRYPTION_KEY
// was also missing from .env.example and render.yaml entirely; both are
// fixed alongside this change.
function requireStrongSecret(envVar: string): string {
  const value = process.env[envVar];
  if (!value || value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${envVar} must be set to a random string of at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return value;
}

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
  projectAccessMode: rolloutMode('PROJECT_ACCESS_MODE', ['off', 'log', 'enforce'] as const, 'log'),
  // Phase 2: privileged (all-projects) roles get a per-request database check of role and active
  // flag, independent of Redis. privileged (default) | all | off. See SessionFreshnessGuard.
  // Phase 2: legacy (company-wide) API keys on project-level Public API routes. off | log (default) | enforce.
  apiKeyProjectScopeMode: rolloutMode('API_KEY_PROJECT_SCOPE_MODE', ['off', 'log', 'enforce'] as const, 'log'),
  sessionFreshnessDbCheck: rolloutMode('SESSION_FRESHNESS_DB_CHECK', ['privileged', 'all', 'off'] as const, 'all'),
  // Extra company roles (comma-separated) that may see every project.
  projectAccessExtraRoles: process.env.PROJECT_ACCESS_EXTRA_ALL_ROLES ?? '',
  // Used by CredentialEncryptionService (common/crypto/) to derive the
  // AES-256-GCM key for OAuth email-integration tokens and BYO AI provider
  // credentials. No insecure fallback; the process refuses to start
  // without a real, sufficiently random value set.
  credentialEncryptionKey: requireStrongSecret('CREDENTIAL_ENCRYPTION_KEY'),
}));
