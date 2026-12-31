import { Injectable } from '@nestjs/common';
import type { IssueSummary, IssueDashboard, IssueDashboardPerson } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { issueOverdue } from './issue-overdue.sql';

// Read-only issue counts for the project dashboard, the manager dashboard and the Reports KPI page/PDF.
// Moved out of IssuesService unchanged.
@Injectable()
export class IssueDashboardService {
  constructor(private readonly db: DatabaseService) {}

  // ── Dashboard summary ─────────────────────────────────────────────────────
  // viewerId narrows the counts to the viewer's own issues when they are a subcontractor on the project.
  async getSummary(companyId: string, projectId: string, viewerId?: string): Promise<IssueSummary> {
    const viewer = viewerId ?? null;
    const [summary] = await this.db.withTenant(companyId, sql => sql<IssueSummary[]>`
      SELECT
        COUNT(*)                                                               AS total,
        COUNT(*) FILTER (WHERE status = 'open')                               AS open,
        -- Everything not yet resolved, closed or void: the Issues list's "Open" view.
        COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed','void'))    AS active,
        COUNT(*) FILTER (WHERE status IN ('assigned','in_progress','under_review','pending_verification','waiting_for_information','reopened')) AS in_progress,
        COUNT(*) FILTER (WHERE status = 'resolved')                           AS resolved,
        COUNT(*) FILTER (WHERE status = 'closed')                             AS closed,
        COUNT(*) FILTER (WHERE priority = 'critical' AND status NOT IN ('resolved','closed','void')) AS critical,
        -- A date-only (midnight UTC) deadline is due at the end of that day.
        COUNT(*) FILTER (WHERE ${issueOverdue(sql)}) AS overdue,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')       AS created_this_week,
        COUNT(*) FILTER (WHERE closed_at  >= NOW() - INTERVAL '7 days')       AS closed_this_week
      FROM issues i
      WHERE project_id = ${projectId} AND company_id = ${companyId}
        AND (i.created_by = ${viewer} OR NOT EXISTS (
          SELECT 1 FROM project_members pm
          WHERE pm.project_id = i.project_id AND pm.user_id = ${viewer} AND pm.role = 'subcontractor'
        ))
    `);
    return summary;
  }

  // ── Reports KPI breakdown ────────────────────────────────────────────────
  // Sibling to getSummary() above; deliberately not folded into it, since
  // other pages already depend on getSummary()'s exact current shape. One
  // GROUP BY query, folded in JS into three Record<string, number> maps
  // (status/priority/discipline), for the Reports feature's KPI dashboard
  // and PDF export (reports.service.ts).
  async getKpiBreakdown(companyId: string, projectId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT status, priority, discipline, COUNT(*) AS count
      FROM issues
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      GROUP BY status, priority, discipline
    `);

    const byStatus: Record<string, number> = {};
    const byPriority: Record<string, number> = {};
    const byDiscipline: Record<string, number> = {};
    for (const row of rows) {
      const count = Number(row.count);
      const status = row.status as string;
      const priority = row.priority as string;
      const discipline = (row.discipline as string | null) ?? 'other';
      byStatus[status] = (byStatus[status] ?? 0) + count;
      byPriority[priority] = (byPriority[priority] ?? 0) + count;
      byDiscipline[discipline] = (byDiscipline[discipline] ?? 0) + count;
    }
    return { byStatus, byPriority, byDiscipline };
  }

  // Manager dashboard: status and priority counts plus each person's figures,
  // over every issue in the project. Computed here rather than in the browser
  // from one page of the list, which only ever held the latest 100 issues.
  async getDashboard(companyId: string, projectId: string): Promise<IssueDashboard> {
    const { byStatus, byPriority } = await this.getKpiBreakdown(companyId, projectId);
    const rows = await this.db.withTenant(companyId, sql => sql<{
      userId: string; name: string | null; raised: string; open: string; inProgress: string;
      resolved: string; closed: string; overdue: string; avgCloseDays: string | null;
    }[]>`
      WITH people AS (
        SELECT created_by AS user_id FROM issues
          WHERE project_id = ${projectId} AND company_id = ${companyId} AND created_by IS NOT NULL
        UNION
        SELECT assigned_to FROM issues
          WHERE project_id = ${projectId} AND company_id = ${companyId} AND assigned_to IS NOT NULL
      )
      SELECT
        p.user_id,
        NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS name,
        (SELECT COUNT(*) FROM issues r WHERE r.project_id = ${projectId} AND r.company_id = ${companyId} AND r.created_by = p.user_id) AS raised,
        COUNT(i.id) FILTER (WHERE i.status = 'open') AS open,
        COUNT(i.id) FILTER (WHERE i.status IN ('in_progress', 'assigned')) AS in_progress,
        COUNT(i.id) FILTER (WHERE i.status = 'resolved') AS resolved,
        COUNT(i.id) FILTER (WHERE i.status = 'closed') AS closed,
        -- A date-only (midnight UTC) deadline is due at the end of that day, as in getSummary().
        COUNT(i.id) FILTER (WHERE ${issueOverdue(sql)}) AS overdue,
        AVG(EXTRACT(EPOCH FROM (i.closed_at - i.created_at)) / 86400.0)
          FILTER (WHERE i.status = 'closed' AND i.closed_at IS NOT NULL) AS avg_close_days
      FROM people p
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN issues i ON i.assigned_to = p.user_id AND i.project_id = ${projectId} AND i.company_id = ${companyId}
      GROUP BY p.user_id, u.first_name, u.last_name
    `);
    const people: IssueDashboardPerson[] = rows.map((r) => ({
      userId: r.userId,
      name: r.name ?? 'Unknown',
      raised: Number(r.raised),
      open: Number(r.open),
      inProgress: Number(r.inProgress),
      resolved: Number(r.resolved),
      closed: Number(r.closed),
      overdue: Number(r.overdue),
      avgCloseDays: r.avgCloseDays === null ? null : Number(r.avgCloseDays),
    }));
    people.sort((a, b) => b.raised + b.open + b.inProgress - (a.raised + a.open + a.inProgress));
    return { byStatus, byPriority, people };
  }

  // Mirrors findAll()'s join pattern (assigned_to_name via u_assignee);
  // used by the Reports KPI dashboard/PDF for its "currently open" table,
  // not a general-purpose list endpoint, hence the flat limit + no pagination.
  async getOpenList(companyId: string, projectId: string, limit = 50) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT
        i.id, i.issue_number, i.title, i.status, i.priority, i.discipline, i.deadline,
        u_assignee.first_name || ' ' || u_assignee.last_name AS assigned_to_name
      FROM issues i
      LEFT JOIN users u_assignee ON u_assignee.id = i.assigned_to
      WHERE i.project_id = ${projectId} AND i.company_id = ${companyId}
        AND i.status NOT IN ('resolved', 'closed', 'void')
      ORDER BY
        CASE i.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        i.created_at DESC
      LIMIT ${limit}
    `);
  }
}
