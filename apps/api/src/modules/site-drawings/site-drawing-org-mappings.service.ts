import { Injectable } from '@nestjs/common';
import type { SiteDrawingOrgMapping, SiteDrawingOrgMappingRole } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';

interface SiteDrawingOrgMappingRow {
  id: string; companyId: string; projectId: string; pattern: string; organizationName: string;
  role: SiteDrawingOrgMappingRole; createdBy: string; createdAt: string;
}

function toOrgMapping(row: SiteDrawingOrgMappingRow): SiteDrawingOrgMapping {
  return {
    id: row.id, companyId: row.companyId, projectId: row.projectId, pattern: row.pattern,
    organizationName: row.organizationName, role: row.role, createdBy: row.createdBy, createdAt: row.createdAt,
  };
}

// A project's drawing-number pattern -> organization mappings (site_drawing_org_mappings).
@Injectable()
export class SiteDrawingOrgMappingsService {
  constructor(private readonly db: DatabaseService) {}

  async listOrgMappings(companyId: string, projectId: string): Promise<SiteDrawingOrgMapping[]> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const rows = await this.db.withTenant(companyId, sql => sql<SiteDrawingOrgMappingRow[]>`
      SELECT * FROM site_drawing_org_mappings WHERE project_id = ${projectId} ORDER BY pattern ASC
    `);
    return rows.map(toOrgMapping);
  }

  async createOrgMapping(
    companyId: string, projectId: string, userId: string, pattern: string, organizationName: string, role: SiteDrawingOrgMappingRole,
  ): Promise<SiteDrawingOrgMapping> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [row] = await this.db.withTenant(companyId, sql => sql<SiteDrawingOrgMappingRow[]>`
      INSERT INTO site_drawing_org_mappings (company_id, project_id, pattern, organization_name, role, created_by)
      VALUES (${companyId}, ${projectId}, ${pattern}, ${organizationName}, ${role}, ${userId})
      ON CONFLICT (project_id, pattern, role) DO UPDATE SET organization_name = EXCLUDED.organization_name
      RETURNING *
    `);
    return toOrgMapping(row);
  }

  async deleteOrgMapping(companyId: string, projectId: string, mappingId: string): Promise<void> {
    await assertProjectInCompany(this.db, companyId, projectId);
    await this.db.withTenant(companyId, sql => sql`
      DELETE FROM site_drawing_org_mappings WHERE id = ${mappingId} AND project_id = ${projectId}
    `);
  }
}
