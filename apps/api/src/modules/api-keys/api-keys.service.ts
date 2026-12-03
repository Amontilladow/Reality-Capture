import { randomBytes, createHash } from 'crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import { DatabaseService } from '../../database/database.service';

const KEY_PREFIX = 'rc_live_';

@Injectable()
export class ApiKeysService {
  constructor(private readonly db: DatabaseService) {}

  // The full secret is shown to the caller exactly once, at creation;
  // only its SHA-256 hash is ever persisted (see migration 056's comment
  // for why this mirrors refresh_tokens' hashing, not progress-report-share's
  // raw-token storage). Losing it means generating a new key; there is no
  // "reveal" endpoint, same as a password.
  //
  // Phase 2: every new key is project-scoped. projectIds is validated at the HTTP layer
  // (CreateApiKeyDto requires at least one); a key created with none (only possible from code, not
  // over HTTP) is scoped to nothing and therefore unusable, never company-wide.
  async create(companyId: string, userId: string, name: string, projectIds: string[] = []) {
    const secret = randomBytes(24).toString('hex');
    const fullKey = `${KEY_PREFIX}${secret}`;
    const keyHash = createHash('sha256').update(fullKey).digest('hex');
    const keyPrefix = `${KEY_PREFIX}${secret.slice(0, 8)}`;

    const ids = Array.from(new Set(projectIds));
    const row = await this.db.withTenant(companyId, async (sql) => {
      if (ids.length) await this.assertProjectsInCompany(sql, companyId, ids);
      const [created] = await sql`
        INSERT INTO api_keys (company_id, name, key_prefix, key_hash, created_by, project_access)
        VALUES (${companyId}, ${name}, ${keyPrefix}, ${keyHash}, ${userId}, 'scoped')
        RETURNING id, name, key_prefix, scopes, project_access, created_at
      `;
      if (ids.length) await this.writeProjects(sql, companyId, created.id as string, ids, userId);
      return created;
    });

    return { ...row, projectIds: ids, apiKey: fullKey };
  }

  // Replaces the project list of an active key and makes it scoped (this is how a legacy
  // company-wide key is converted).
  async setProjects(companyId: string, keyId: string, userId: string, projectIds: string[]) {
    const ids = Array.from(new Set(projectIds));
    return this.db.withTenant(companyId, async (sql) => {
      const [key] = await sql`SELECT id FROM api_keys WHERE id = ${keyId} AND company_id = ${companyId} AND revoked_at IS NULL`;
      if (!key) throw new NotFoundException({ code: 'API_KEY_NOT_FOUND', message: 'No active API key found with that id.' });
      await this.assertProjectsInCompany(sql, companyId, ids);
      await sql`DELETE FROM api_key_projects WHERE api_key_id = ${keyId} AND company_id = ${companyId}`;
      await this.writeProjects(sql, companyId, keyId, ids, userId);
      await sql`UPDATE api_keys SET project_access = 'scoped' WHERE id = ${keyId} AND company_id = ${companyId}`;
      return { id: keyId, projectAccess: 'scoped', projectIds: ids };
    });
  }

  private async assertProjectsInCompany(sql: TransactionSql, companyId: string, ids: string[]) {
    const found = await sql`SELECT id FROM projects WHERE company_id = ${companyId} AND id = ANY(${ids}::uuid[])`;
    if (found.length !== ids.length) {
      throw new BadRequestException({ code: 'INVALID_PROJECTS', message: 'One or more projects do not exist in this company.' });
    }
  }

  private async writeProjects(sql: TransactionSql, companyId: string, keyId: string, ids: string[], userId: string) {
    await sql`
      INSERT INTO api_key_projects (api_key_id, project_id, company_id, created_by)
      SELECT ${keyId}, p, ${companyId}, ${userId} FROM unnest(${ids}::uuid[]) AS p
      ON CONFLICT (api_key_id, project_id) DO NOTHING
    `;
  }

  // Never selects key_hash: same "don't re-display a bearer credential"
  // practice as rfi-external-access.service.ts's list().
  async list(companyId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT k.id, k.name, k.key_prefix, k.scopes, k.project_access, k.last_used_at, k.revoked_at, k.created_by, k.created_at,
             COALESCE(array_agg(kp.project_id) FILTER (WHERE kp.project_id IS NOT NULL), '{}') AS project_ids
      FROM api_keys k
      LEFT JOIN api_key_projects kp ON kp.api_key_id = k.id
      WHERE k.company_id = ${companyId}
      GROUP BY k.id
      ORDER BY k.created_at DESC
    `);
  }

  async revoke(companyId: string, keyId: string, userId: string) {
    const [revoked] = await this.db.withTenant(companyId, sql => sql`
      UPDATE api_keys SET revoked_at = NOW(), revoked_by = ${userId}
      WHERE id = ${keyId} AND company_id = ${companyId} AND revoked_at IS NULL
      RETURNING id
    `);
    if (!revoked) throw new NotFoundException({ code: 'API_KEY_NOT_FOUND', message: 'No active API key found with that id.' });
    return { message: 'API key revoked.' };
  }
}
