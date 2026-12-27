import { Injectable, BadRequestException } from '@nestjs/common';
import type { CompanyRole, WorkspacePreferences } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { isValidTimeZone } from './priority-rules';
import type { UpdatePreferencesDto } from './dto/workspace.dto';

// The caller's own workspace preferences (time zone, clock format, dashboard
// perspective), kept in users.preferences and scoped to the caller's own row.

const MANAGEMENT_ROLES: ReadonlySet<CompanyRole> = new Set<CompanyRole>([
  'super_admin', 'company_admin', 'chairman', 'general_manager', 'operations_manager', 'mep_general_manager',
  'civil_operations_manager', 'mep_operations_manager', 'it_manager', 'client_project_director', 'client_project_manager', 'technical_director',
  'engineering_manager', 'project_manager', 'project_director', 'commercial_manager', 'client_representative',
]);

@Injectable()
export class WorkspacePreferencesService {
  constructor(private readonly db: DatabaseService) {}

  async getPreferences(companyId: string, userId: string, companyRole?: CompanyRole) {
    const [row] = await this.db.withTenant(companyId, (sql) => sql`
      SELECT preferences FROM users WHERE id = ${userId} AND company_id = ${companyId}
    `);
    const p = (row?.preferences ?? {}) as Record<string, unknown>;
    const prefs: WorkspacePreferences = {
      timezone: isValidTimeZone(p.timezone) ? p.timezone : null,
      clockFormat: p.clockFormat === '12h' || p.clockFormat === '24h' ? p.clockFormat : 'auto',
      perspective: p.dashboardPerspective === 'management' || p.dashboardPerspective === 'engineer' ? p.dashboardPerspective : 'auto',
    };
    return { ...prefs, defaultPerspective: companyRole && MANAGEMENT_ROLES.has(companyRole) ? 'management' : 'engineer' };
  }

  async updatePreferences(companyId: string, userId: string, dto: UpdatePreferencesDto, companyRole?: CompanyRole) {
    const patch: Record<string, unknown> = {};
    if (dto.timezone !== undefined) {
      if (dto.timezone !== null && !isValidTimeZone(dto.timezone)) throw new BadRequestException('Unknown time zone');
      patch.timezone = dto.timezone;
    }
    if (dto.clockFormat !== undefined) patch.clockFormat = dto.clockFormat;
    if (dto.perspective !== undefined) patch.dashboardPerspective = dto.perspective;
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE users SET preferences = preferences || ${sql.json(patch)}, updated_at = NOW()
      WHERE id = ${userId} AND company_id = ${companyId}
    `);
    return this.getPreferences(companyId, userId, companyRole);
  }

  /** The caller's timezone: their saved preference, else the browser's, else UTC. */
  async resolveTimeZone(companyId: string, userId: string, browserTz?: string): Promise<string> {
    const prefs = await this.getPreferences(companyId, userId);
    if (prefs.timezone) return prefs.timezone;
    if (isValidTimeZone(browserTz)) return browserTz;
    return 'UTC';
  }
}
