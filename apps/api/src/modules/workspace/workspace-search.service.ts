import { Injectable, Optional } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { subcontractorProjects, projectNames } from './workspace-queries';

// Cross-module search from the workspace: projects, records, people, the
// caller's own tasks and saved items. Never surfaces records of a project
// the caller cannot open, and a subcontractor member sees only RFIs on
// their subcontracted projects.

@Injectable()
export class WorkspaceSearchService {
  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {}

  async search(companyId: string, userId: string, query: string, companyRole?: CompanyRole) {
    const q = query.trim();
    if (q.length < 2) return { query: q, results: [] };
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    // Hybrid project-access policy: search never surfaces records of projects the
    // caller cannot access (the management team sees all; applied in enforce mode).
    const visibleIds = companyRole && this.projectAccess
      ? await this.projectAccess.accessibleProjectIds(companyId, userId, companyRole)
      : null;
    return this.db.withTenant(companyId, async (sql) => {
      const subcontractor = await subcontractorProjects(sql, userId);
      const hidden = visibleIds
        ? (await sql`SELECT id FROM projects WHERE company_id = ${companyId} AND NOT (id = ANY(${visibleIds}::uuid[]))`).map((r) => r.id as string)
        : [];
      const sub = [...subcontractor, ...hidden];
      const rows = await sql`
        (SELECT 'project' AS type, p.id, p.id AS project_id, p.code AS reference, p.name AS title, p.status AS status, NULL AS record_type
          FROM projects p WHERE p.company_id = ${companyId} AND p.status <> 'archived' AND NOT (p.id = ANY(${sub}::uuid[])) AND (p.name ILIKE ${like} OR p.code ILIKE ${like}) LIMIT 5)
        UNION ALL
        (SELECT 'issue', i.id, i.project_id, i.issue_number, i.title, i.status::text, NULL
          FROM issues i WHERE i.company_id = ${companyId} AND NOT (i.project_id = ANY(${sub}::uuid[])) AND (i.title ILIKE ${like} OR i.issue_number ILIKE ${like})
          ORDER BY i.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'rfi', r.id, r.project_id, r.rfi_number, r.subject, r.status, NULL
          FROM rfis r WHERE r.company_id = ${companyId}
            AND (NOT (r.project_id = ANY(${sub}::uuid[])) OR r.created_by = ${userId} OR r.assigned_to = ${userId})
            AND (r.subject ILIKE ${like} OR r.rfi_number ILIKE ${like})
          ORDER BY r.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND NOT (s.project_id = ANY(${sub}::uuid[])) AND (s.title ILIKE ${like} OR s.snag_number ILIKE ${like})
          ORDER BY s.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND NOT (q.project_id = ANY(${sub}::uuid[])) AND (q.subject ILIKE ${like} OR q.record_number ILIKE ${like})
          ORDER BY q.updated_at DESC LIMIT 6)
        UNION ALL
        -- Projects Documents Hub: every category is searchable; record_type carries the category so the result is
        -- labelled and opens on its own tab (a Site Drawing reads and opens exactly as before).
        (SELECT 'drawing', d.id, d.project_id, d.drawing_number, d.drawing_title, d.current_workflow_status::text, d.document_category::text
          FROM site_drawings d WHERE d.company_id = ${companyId} AND NOT (d.project_id = ANY(${sub}::uuid[])) AND (d.drawing_title ILIKE ${like} OR d.drawing_number ILIKE ${like})
          ORDER BY d.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'user', u.id, NULL, u.email, u.first_name || ' ' || u.last_name, NULL, NULL
          FROM users u WHERE u.company_id = ${companyId} AND u.is_active
            AND (u.first_name || ' ' || u.last_name ILIKE ${like} OR u.email ILIKE ${like}) LIMIT 5)
        UNION ALL
        (SELECT 'task', t.id, t.project_id, NULL, t.title, t.status, NULL
          FROM user_tasks t WHERE t.company_id = ${companyId} AND t.user_id = ${userId} AND t.title ILIKE ${like}
          ORDER BY t.updated_at DESC LIMIT 5)
        UNION ALL
        (SELECT 'saved', s.item_id, s.project_id, s.item_type, s.label, NULL, s.item_type
          FROM saved_items s WHERE s.company_id = ${companyId} AND s.user_id = ${userId} AND s.label ILIKE ${like} LIMIT 5)
      `;
      const names = await projectNames(sql, companyId, rows.map((r) => r.projectId as string | null));
      return { query: q, results: rows.map((r) => ({ ...r, projectName: r.projectId ? names.get(r.projectId as string) ?? null : null })) };
    });
  }
}
