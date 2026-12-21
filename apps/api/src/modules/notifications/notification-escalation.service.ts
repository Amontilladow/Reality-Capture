import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../../database/database.service';
import { ISSUE_FINAL_STATUSES } from '@engineeringos/types';
import { NotificationsService } from './notifications.service';

// How long a critical, action-required notification can sit
// unacknowledged before it escalates to the recipient's manager (master
// spec section 6's own escalation rule). A fixed default for now --
// per-category/per-company configurable thresholds are a natural Phase 4
// follow-up once there's a real admin console surface to set them from,
// but a working fixed rule beats no escalation at all.
const ESCALATION_THRESHOLD_HOURS = 2;

// Runs across every company (same withSystemBypass + per-company
// withTenant() split as IssueScheduledRemindersService's own cron, for
// the same reason: the overdue scan spans company boundaries, but every
// write it makes belongs to one company and must go through that
// company's RLS context). Escalation bypasses the recipient's own
// mute/channel preferences by design -- see dispatchChannels()'s own
// comment in notifications.service.ts for the matching override on the
// *original* notification's email delivery.
@Injectable()
export class NotificationEscalationService {
  private readonly logger = new Logger(NotificationEscalationService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('*/15 * * * *')
  async handleCron() {
    try {
      const result = await this.escalateOverdue();
      if (result.closedOut > 0) {
        this.logger.log(`Closed ${result.closedOut} pending notification(s) whose issue is already resolved, closed or void.`);
      }
      if (result.escalated > 0) {
        this.logger.log(`Escalated ${result.escalated} unacknowledged critical notification(s) (${result.checked} overdue).`);
      }
    } catch (err) {
      this.logger.error('Notification escalation check failed', err as Error);
    }
  }

  // Owner's rule (19 Dec 2026): an issue that is verified and closed must
  // never come back. Every pending action-required notification about an
  // issue that is already resolved, closed or void is closed here first,
  // escalations included, so nothing about a finished issue is escalated
  // or left waiting for an acknowledgement nobody needs to give.
  // IssuesService closes them at the moment the issue finishes; this sweep
  // is the safety net for anything that slipped past that (a failed write,
  // or the escalations that were already open before this rule existed).
  async closeOutFinishedIssueNotifications(): Promise<number> {
    const stale = await this.db.withSystemBypass(sql => sql`
      SELECT n.company_id, n.resource_id
      FROM notifications n
      JOIN issues i ON i.id = n.resource_id AND i.company_id = n.company_id
      WHERE n.resource_type = 'issue' AND n.action_required = true AND n.acknowledged_at IS NULL
        AND i.status::text = ANY(${[...ISSUE_FINAL_STATUSES]}::text[])
      GROUP BY n.company_id, n.resource_id
    `);

    let closedOut = 0;
    for (const row of stale) {
      closedOut += await this.notifications.resolveForResource(row.companyId as string, 'issue', row.resourceId as string);
    }
    return closedOut;
  }

  async escalateOverdue(): Promise<{ checked: number; escalated: number; closedOut: number }> {
    const closedOut = await this.closeOutFinishedIssueNotifications();

    // Bound as a real parameter rather than interpolated into the SQL text:
    // `${n}` inside a sql`` tagged template becomes a bind parameter, not a
    // literal substitution, so `INTERVAL '${n} hours'` would try (and fail)
    // to bind a parameter *inside* an already-quoted string literal. A
    // plain JS Date comparison avoids that entirely.
    const cutoff = new Date(Date.now() - ESCALATION_THRESHOLD_HOURS * 60 * 60 * 1000);
    const overdue = await this.db.withSystemBypass(sql => sql`
      SELECT n.id, n.company_id, n.user_id, n.type, n.title, n.body, n.resource_type, n.resource_id, n.project_id
      FROM notifications n
      WHERE n.priority = 'critical' AND n.action_required = true
        AND n.acknowledged_at IS NULL AND n.escalated_at IS NULL
        AND n.created_at <= ${cutoff}
        AND NOT EXISTS (
          SELECT 1 FROM issues i
          WHERE n.resource_type = 'issue' AND i.id = n.resource_id AND i.company_id = n.company_id
            AND i.status::text = ANY(${[...ISSUE_FINAL_STATUSES]}::text[])
        )
    `);

    let escalated = 0;
    for (const n of overdue) {
      const companyId = n.companyId as string;
      const notificationId = n.id as string;
      const recipientId = n.userId as string;

      // Marked escalated (attempted) regardless of whether a manager is
      // found below: either way, this exact notification should never be
      // re-scanned by the next cron tick.
      await this.db.withTenant(companyId, sql => sql`
        UPDATE notifications SET escalated_at = NOW() WHERE id = ${notificationId} AND company_id = ${companyId}
      `);

      const [line] = await this.db.withTenant(companyId, sql => sql`
        SELECT manager_id FROM workforce_reporting_lines WHERE user_id = ${recipientId}
      `);
      if (!line?.managerId) {
        this.logger.warn(`Notification ${notificationId} is overdue for escalation but user ${recipientId} has no manager configured -- skipping.`);
        continue;
      }

      await this.notifications.create(companyId, {
        userId: line.managerId as string,
        type: `${n.type as string}_escalated`,
        title: `Escalated (unacknowledged ${ESCALATION_THRESHOLD_HOURS}h+): ${n.title as string}`,
        body: n.body as string | null,
        resourceType: n.resourceType as string | null,
        resourceId: n.resourceId as string | null,
        projectId: n.projectId as string | null,
        createdBy: recipientId,
        category: 'escalation',
        priority: 'critical',
        actionRequired: true,
      });
      escalated++;
    }

    return { checked: overdue.length, escalated, closedOut };
  }
}
