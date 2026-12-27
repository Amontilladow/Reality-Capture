import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { groupLogicalDrawings, loadRegisterMembers } from './logical-register';
import { documentCategoryFilter } from './document-scope';

export interface SiteDrawingDashboardStats {
  total: number; currentAuthorized: number; superseded: number; underReview: number;
  newlyReceived: number; requiringAttention: number; recentRevisionActivity: number; pendingReview: number;
}

// ── Landing dashboard stats ─────────────────────────────────────────────
// One pass over the register's status columns, server-side -- the Hub
// page needs this on first load alongside the filtered list, not a
// second full client-side scan of whatever page happens to be loaded.
// Per document category (default Site Drawings: the drawing KPIs, exactly as before migration 131).
@Injectable()
export class SiteDrawingDashboardService {
  constructor(private readonly db: DatabaseService) {}

  async getDashboardStats(companyId: string, projectId: string, documentCategory?: string): Promise<SiteDrawingDashboardStats> {
    const category = documentCategoryFilter(documentCategory);
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const groups = groupLogicalDrawings(await loadRegisterMembers(sql, projectId, null, category));
      const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
      const counts = {
        total: groups.length,
        currentAuthorized: groups.filter((g) => ['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION'].includes(g.representative.currentWorkflowStatus) && !g.representative.currentIsSuperseded).length,
        superseded: groups.filter((g) => g.representative.currentIsSuperseded).length,
        underReview: groups.filter((g) => g.representative.currentWorkflowStatus === 'UNDER_REVIEW').length,
        newlyReceived: groups.filter((g) => g.firstCreatedAt.getTime() > weekAgo).length,
        requiringAttention: groups.filter((g) => ['UNKNOWN', 'REJECTED', 'WITHDRAWN', 'REVISE_RESUBMIT'].includes(g.representative.currentWorkflowStatus)).length,
      };
      const [{ recentRevisionActivity }] = await sql<{ recentRevisionActivity: string }[]>`
        SELECT count(*) AS "recentRevisionActivity" FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id
        WHERE r.project_id = ${projectId} AND d.document_category = ${category} AND r.created_at > now() - interval '7 days'
      `;
      // Revisions waiting in the Review Queue (a value to check, or a
      // conflict such as two different files for one revision) need a
      // person, so they count as requiring attention too (user test 19 Dec
      // 2026: one conflict in the queue, 0 requiring attention here).
      const [{ pendingReview }] = await sql<{ pendingReview: string }[]>`
        SELECT count(*) AS "pendingReview" FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id
        WHERE r.project_id = ${projectId} AND d.document_category = ${category} AND r.extraction_status IN ('NEEDS_REVIEW', 'CONFLICT')
      `;
      return {
        ...counts,
        requiringAttention: counts.requiringAttention + Number(pendingReview),
        pendingReview: Number(pendingReview),
        recentRevisionActivity: Number(recentRevisionActivity),
      };
    });
  }
}
