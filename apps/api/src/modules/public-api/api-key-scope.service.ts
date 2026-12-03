import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service';
import type { ApiKeyContext } from '../../common/decorators/current-api-key.decorator';

export type ApiKeyScopeMode = 'off' | 'log' | 'enforce';

// Security remediation (Phase 2): project-level scopes for Public API keys.
//
// Company isolation is separate and unchanged: every query still runs under withTenant(companyId)
// with RLS, so a key can never reach another company however it is scoped. This adds the second
// boundary the owner required: inside its own company, a key reaches only the projects it was
// explicitly given.
//
//   scoped key        allowed only for projects in api_key_projects, always (no flag).
//   legacy_all key    (every key that existed before migration 107) governed by
//                     API_KEY_PROJECT_SCOPE_MODE: off = allowed, log = allowed and logged
//                     (default), enforce = refused until an admin assigns projects.
@Injectable()
export class ApiKeyScopeService {
  private readonly logger = new Logger(ApiKeyScopeService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  get mode(): ApiKeyScopeMode {
    const m = this.config.get<string>('app.apiKeyProjectScopeMode');
    return m === 'off' || m === 'enforce' ? m : 'log';
  }

  // A key without a recorded access type is treated as scoped (fail closed).
  private isLegacy(key: ApiKeyContext): boolean {
    return key.projectAccess === 'legacy_all';
  }

  async assertProjectAllowed(key: ApiKeyContext, projectId: string, route: string): Promise<void> {
    if (this.isLegacy(key)) {
      this.legacyDecision(key, route);
      return;
    }
    const rows = await this.db.withTenant(key.companyId, (sql) => sql`
      SELECT 1 AS ok FROM api_key_projects
      WHERE api_key_id = ${key.apiKeyId} AND project_id = ${projectId} AND company_id = ${key.companyId}
    `);
    if (rows.length === 0) {
      throw new ForbiddenException({ code: 'API_KEY_PROJECT_NOT_ALLOWED', message: 'This API key is not authorised for this project.' });
    }
  }

  // For the project listing: null = no restriction (legacy key outside enforce mode), otherwise the
  // exact list of projects the key may see.
  async allowedProjectIds(key: ApiKeyContext, route: string): Promise<string[] | null> {
    if (this.isLegacy(key)) {
      this.legacyDecision(key, route);
      return null;
    }
    const rows = await this.db.withTenant(key.companyId, (sql) => sql`
      SELECT project_id FROM api_key_projects WHERE api_key_id = ${key.apiKeyId} AND company_id = ${key.companyId}
    `);
    return rows.map((r) => r.projectId as string);
  }

  private legacyDecision(key: ApiKeyContext, route: string): void {
    const mode = this.mode;
    if (mode === 'off') return;
    if (mode === 'enforce') {
      throw new ForbiddenException({
        code: 'API_KEY_PROJECT_SCOPE_REQUIRED',
        message: 'This API key has no project scope. Ask a company administrator to assign projects to it.',
      });
    }
    this.logger.warn(`Legacy company-wide API key used on a project-level route (mode=log): key=${key.apiKeyId} route=${route}`);
  }
}
