import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { NotificationsService, type NotificationPriority } from '../notifications/notifications.service';

// Drawing notifications for one person: the per-drawing "Notify me" toggle
// and operational messages such as an import's result. Project-wide drawing
// change notifications go through the outbox (see notifications/), not here.
@Injectable()
export class SiteDrawingWatchersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  // An operational message for ONE person (for example the user who ran an import), not a project broadcast.
  async notifyUser(
    companyId: string, projectId: string, userId: string,
    input: { type: string; title: string; resourceType: string; resourceId: string; priority?: NotificationPriority; oncePerResource?: boolean },
  ): Promise<void> {
    const { oncePerResource, ...notification } = input;
    // oncePerResource: a retried background job (the import runs up to 3
    // attempts) must not tell the same person the same thing twice (user
    // test 19 Dec 2026: one import email delivered twice).
    if (oncePerResource) {
      const [already] = await this.db.withTenant(companyId, sql => sql`
        SELECT 1 FROM notifications
        WHERE company_id = ${companyId} AND user_id = ${userId}
          AND type = ${notification.type} AND resource_id = ${notification.resourceId}
        LIMIT 1
      `);
      if (already) return;
    }
    await this.notifications.create(companyId, { ...notification, category: 'drawing', userId, projectId });
  }

  // ── Per-drawing "Notify me" toggle (watchers) ───────────────────────────
  // Every project member is watching every drawing unless they've
  // explicitly muted it (site_drawing_notification_mutes holds only that
  // exception, never a row for the default "watching" state; see migration
  // 088's own comment). A personal preference, not a document-control
  // decision: no RequireCategoryAction gate in the controller, same as
  // NotificationsController's /preferences endpoints.

  async isWatchingDrawing(companyId: string, projectId: string, drawingId: string, userId: string): Promise<boolean> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [mute] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM site_drawing_notification_mutes WHERE drawing_id = ${drawingId} AND user_id = ${userId}
    `);
    return !mute;
  }

  async setWatchingDrawing(companyId: string, projectId: string, drawingId: string, userId: string, notify: boolean): Promise<{ notifying: boolean }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    await this.db.withTenant(companyId, async (sql) => {
      const [drawing] = await sql`SELECT id FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId}`;
      if (!drawing) throw new NotFoundException(`Drawing ${drawingId} not found.`);

      if (notify) {
        await sql`DELETE FROM site_drawing_notification_mutes WHERE drawing_id = ${drawingId} AND user_id = ${userId}`;
      } else {
        await sql`
          INSERT INTO site_drawing_notification_mutes (company_id, project_id, drawing_id, user_id)
          VALUES (${companyId}, ${projectId}, ${drawingId}, ${userId})
          ON CONFLICT (drawing_id, user_id) DO NOTHING
        `;
      }
    });
    return { notifying: notify };
  }
}
