import { Injectable, NotFoundException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import { DatabaseService } from '../../database/database.service';
import type { SaveItemDto } from './dto/workspace.dto';

// The caller's saved items (bookmarks to project records and their own
// tasks), scoped to the caller's company and their own user_id.

@Injectable()
export class WorkspaceSavedItemsService {
  constructor(private readonly db: DatabaseService) {}

  async listSaved(companyId: string, userId: string) {
    return this.db.withTenant(companyId, (sql) => sql`
      SELECT s.id, s.item_type, s.item_id, s.label, s.note, s.project_id, p.name AS project_name, s.created_at,
             CASE WHEN s.item_type = 'qaqc' THEN (SELECT q.record_type FROM qaqc_records q WHERE q.id = s.item_id) END AS record_type,
             -- A saved record that was deleted since (user test 19 Dec 2026:
             -- a saved issue opened a bare "Issue not found." page).
             CASE s.item_type
               WHEN 'issue' THEN NOT EXISTS (SELECT 1 FROM issues i WHERE i.id = s.item_id)
               WHEN 'rfi' THEN NOT EXISTS (SELECT 1 FROM rfis r WHERE r.id = s.item_id)
               WHEN 'snag' THEN NOT EXISTS (SELECT 1 FROM snag_items n WHERE n.id = s.item_id)
               WHEN 'qaqc' THEN NOT EXISTS (SELECT 1 FROM qaqc_records q WHERE q.id = s.item_id)
               ELSE FALSE
             END AS missing
      FROM saved_items s LEFT JOIN projects p ON p.id = s.project_id
      WHERE s.company_id = ${companyId} AND s.user_id = ${userId}
      ORDER BY s.created_at DESC
      LIMIT 500
    `);
  }

  async saveItem(companyId: string, userId: string, dto: SaveItemDto) {
    return this.db.withTenant(companyId, async (sql) => {
      // Only records the caller can already see may be saved: the record
      // must exist in their company (RLS) and, for a task, be their own.
      const label = await this.recordLabel(sql, companyId, userId, dto.itemType, dto.itemId);
      if (!label) throw new NotFoundException('Item not found');
      const [row] = await sql`
        INSERT INTO saved_items (company_id, user_id, project_id, item_type, item_id, label, note)
        VALUES (${companyId}, ${userId}, ${label.projectId}, ${dto.itemType}, ${dto.itemId}, ${label.label}, ${dto.note ?? null})
        ON CONFLICT (user_id, item_type, item_id) DO UPDATE SET note = COALESCE(EXCLUDED.note, saved_items.note), label = EXCLUDED.label
        RETURNING id, item_type, item_id, label, note, project_id, created_at
      `;
      return row;
    });
  }

  async removeSaved(companyId: string, userId: string, itemType: string, itemId: string) {
    return this.db.withTenant(companyId, async (sql) => {
      await sql`DELETE FROM saved_items WHERE company_id = ${companyId} AND user_id = ${userId} AND item_type = ${itemType} AND item_id = ${itemId}`;
      return { itemType, itemId };
    });
  }

  private async recordLabel(sql: TransactionSql, companyId: string, userId: string, type: string, id: string): Promise<{ label: string; projectId: string | null } | null> {
    const pick = async (q: Promise<readonly Record<string, unknown>[]>) => {
      const [r] = await q;
      return r ? { label: String(r.label), projectId: (r.projectId as string | null) ?? null } : null;
    };
    switch (type) {
      case 'issue': return pick(sql`SELECT project_id, concat_ws(' · ', issue_number, title) AS label FROM issues WHERE id = ${id} AND company_id = ${companyId}`);
      case 'rfi': return pick(sql`SELECT project_id, concat_ws(' · ', rfi_number, subject) AS label FROM rfis WHERE id = ${id} AND company_id = ${companyId}`);
      case 'snag': return pick(sql`SELECT project_id, concat_ws(' · ', snag_number, title) AS label FROM snag_items WHERE id = ${id} AND company_id = ${companyId}`);
      case 'qaqc': return pick(sql`SELECT project_id, concat_ws(' · ', record_number, subject) AS label FROM qaqc_records WHERE id = ${id} AND company_id = ${companyId}`);
      case 'submittal': return pick(sql`SELECT project_id, concat_ws(' · ', submittal_number, title) AS label FROM submittals WHERE id = ${id} AND company_id = ${companyId}`);
      case 'inspection': return pick(sql`SELECT project_id, concat_ws(' · ', inspection_number, title) AS label FROM qa_inspections WHERE id = ${id} AND company_id = ${companyId}`);
      case 'drawing': return pick(sql`SELECT project_id, concat_ws(' · ', drawing_number, drawing_title) AS label FROM site_drawings WHERE id = ${id} AND company_id = ${companyId}`);
      case 'task': return pick(sql`SELECT project_id, title AS label FROM user_tasks WHERE id = ${id} AND company_id = ${companyId} AND user_id = ${userId}`);
      default: return null;
    }
  }
}
