// apps/api/src/config/app.config.ts
import { registerAs } from '@nestjs/config';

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

export default registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  allowedOrigins: process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173',
  apiUrl: process.env.API_URL ?? 'http://localhost:3000',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',
  aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://localhost:8001',
  // Private apps/adm-gis-prep service (GIS Preparation module); same shared
  // internal secret as the AI service.
  gisPrepServiceUrl: process.env.GIS_PREP_SERVICE_URL ?? 'http://localhost:8002',
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET ?? '',
  // Project-level access policy (security remediation Phase 1); see
  // common/authorization/project-access.service.ts. off | log | enforce.
  projectAccessMode: process.env.PROJECT_ACCESS_MODE ?? 'log',
  // Phase 2: privileged (all-projects) roles get a per-request database check of role and active
  // flag, independent of Redis. privileged (default) | all | off. See SessionFreshnessGuard.
  // Phase 2: legacy (company-wide) API keys on project-level Public API routes. off | log (default) | enforce.
  apiKeyProjectScopeMode: process.env.API_KEY_PROJECT_SCOPE_MODE ?? 'log',
  sessionFreshnessDbCheck: process.env.SESSION_FRESHNESS_DB_CHECK ?? 'privileged',
  // Extra company roles (comma-separated) that may see every project.
  projectAccessExtraRoles: process.env.PROJECT_ACCESS_EXTRA_ALL_ROLES ?? '',
  // Used by CredentialEncryptionService (common/crypto/) to derive the
  // AES-256-GCM key for OAuth email-integration tokens and BYO AI provider
  // credentials. No insecure fallback; the process refuses to start
  // without a real, sufficiently random value set.
  credentialEncryptionKey: requireStrongSecret('CREDENTIAL_ENCRYPTION_KEY'),
}));
