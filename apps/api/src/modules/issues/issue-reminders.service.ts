import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { isFinalIssueStatus, type PaginationQuery } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { IssuesService } from './issues.service';
import type { BroadcastReminderDto } from './dto/broadcast-reminder.dto';
import type { UserReminderDto } from './dto/user-reminder.dto';
import type { WarnUserDto } from './dto/warn-user.dto';
import type { ScheduleIssueReminderDto } from './dto/schedule-issue-reminder.dto';

// Manager reminders and warnings (immediate, logged in issue_reminders / issue_activities) and per-issue scheduled
// reminders. Moved out of IssuesService unchanged; the @Cron jobs that fire scheduled reminders and send automatic
// warnings stay in IssueScheduledRemindersService / IssueWarningService.
@Injectable()
export class IssueRemindersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly issues: IssuesService,
  ) {}

  // ── Reminders ───────────────────────────────────────────────────────────
  // Broadcasts to every open (non-closed/void) issue in the project. One
  // issue_reminders row per affected issue (so the log shows exactly what
  // was sent and to whom; sent_to is that issue's current assignee,
  // which may be null for unassigned issues), plus a 'reminder' activity
  // on each.
  async broadcastReminder(companyId: string, projectId: string, userId: string, dto: BroadcastReminderDto) {
    return this.db.withTenant(companyId, async (sql) => {
      const openIssues = await sql`
        SELECT id, assigned_to FROM issues
        WHERE project_id = ${projectId} AND company_id = ${companyId}
          AND status NOT IN ('resolved', 'closed', 'void')
      `;

      for (const issue of openIssues) {
        await sql`
          INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, sent_at)
          VALUES (${companyId}, ${projectId}, ${issue.id}, ${userId}, ${issue.assignedTo ?? null}, ${dto.message}, NOW())
        `;
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, content, performed_by)
          VALUES (${issue.id}, ${companyId}, 'reminder', ${dto.message}, ${userId})
        `;
      }

      return { remindersSent: openIssues.length };
    });
  }

  // Same pattern as broadcastReminder(), scoped to one user's open issues.
  async userReminder(companyId: string, projectId: string, userId: string, dto: UserReminderDto) {
    return this.db.withTenant(companyId, async (sql) => {
      const userIssues = await sql`
        SELECT id FROM issues
        WHERE project_id = ${projectId} AND company_id = ${companyId}
          AND assigned_to = ${dto.userId}::uuid
          AND status NOT IN ('resolved', 'closed', 'void')
      `;

      for (const issue of userIssues) {
        await sql`
          INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, sent_at)
          VALUES (${companyId}, ${projectId}, ${issue.id}, ${userId}, ${dto.userId}::uuid, ${dto.message}, NOW())
        `;
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, content, performed_by)
          VALUES (${issue.id}, ${companyId}, 'reminder', ${dto.message}, ${userId})
        `;
      }

      return { remindersSent: userIssues.length };
    });
  }

  // One-click "Warn" from the dashboard's per-user KPI row; unlike the
  // scheduled IssueWarningService (which has no real actor and falls back to
  // attributing to the issue's own creator), this always has a real manager
  // triggering it, so performed_by is that manager's own id, not a workaround.
  // Scoped to overdue issues specifically, not all open ones; matches what
  // the KPI row's "overdue" count is actually about.
  async warnUser(companyId: string, projectId: string, performedBy: string, dto: WarnUserDto) {
    return this.db.withTenant(companyId, async (sql) => {
      const overdueIssues = await sql`
        SELECT id, deadline FROM issues
        WHERE project_id = ${projectId} AND company_id = ${companyId}
          AND assigned_to = ${dto.userId}::uuid
          AND status NOT IN ('resolved', 'closed', 'void')
          AND deadline IS NOT NULL
          AND (CASE WHEN deadline = date_trunc('day', deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE deadline END) < NOW()
      `;

      for (const issue of overdueIssues) {
        const overdueDays = Math.max(0, Math.floor((Date.now() - new Date(issue.deadline).getTime()) / (1000 * 60 * 60 * 24)));
        const message = overdueDays >= 1
          ? `Manual warning: issue is overdue by ${overdueDays} day(s).`
          : `Manual warning: issue is past its deadline.`;
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, content, performed_by)
          VALUES (${issue.id}, ${companyId}, 'manual_warning', ${message}, ${performedBy})
        `;
      }

      return { warned: overdueIssues.length };
    });
  }

  async listReminders(companyId: string, projectId: string, query: PaginationQuery) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT
        r.*,
        u_sender.first_name || ' ' || u_sender.last_name    AS sent_by_name,
        u_recipient.first_name || ' ' || u_recipient.last_name AS sent_to_name,
        i.issue_number, i.title AS issue_title,
        COUNT(*) OVER() AS full_count
      FROM issue_reminders r
      LEFT JOIN users u_sender    ON u_sender.id    = r.sent_by
      LEFT JOIN users u_recipient ON u_recipient.id = r.sent_to
      LEFT JOIN issues i          ON i.id           = r.issue_id
      WHERE r.project_id = ${projectId} AND r.company_id = ${companyId}
      ORDER BY r.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  // ══════════════════════════════════════════════════════════════════════
  // Scheduled reminders: a specific future date/time for one issue,
  // targeting its current assignee. Distinct from broadcastReminder()/
  // userReminder() above (admin-only, immediate, all-of-a-user's-issues);
  // open to anyone who can view the issue (no @RequireProjectPermission or
  // @Roles gate), same baseline as forward()/addActivity() already have.
  // ══════════════════════════════════════════════════════════════════════

  async scheduleReminder(companyId: string, projectId: string, issueId: string, userId: string, dto: ScheduleIssueReminderDto) {
    const issue = await this.issues.findOne(companyId, projectId, issueId);
    if (isFinalIssueStatus(issue.status)) {
      throw new BadRequestException({ code: 'ISSUE_FINISHED', message: 'This issue is finished, so there is nothing to remind anyone about.' });
    }
    if (!issue.assignedTo) {
      throw new BadRequestException('This issue has no assignee yet -- assign it to someone before scheduling a reminder.');
    }
    const scheduledFor = new Date(dto.scheduledFor);
    if (Number.isNaN(scheduledFor.getTime()) || scheduledFor.getTime() <= Date.now()) {
      throw new BadRequestException('scheduledFor must be a valid date/time in the future.');
    }

    const [reminder] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, scheduled_for)
      VALUES (${companyId}, ${projectId}, ${issueId}, ${userId}, ${issue.assignedTo ?? null}::uuid, ${dto.message}, ${scheduledFor.toISOString()})
      RETURNING *
    `);
    return reminder;
  }

  // Pending == scheduled but not yet fired (sent_at IS NULL): fired ones
  // already show up in the issue's own Activity feed as a 'reminder' entry,
  // so there's no need to surface them here too.
  async listPendingReminders(companyId: string, projectId: string, issueId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT r.id, r.message, r.scheduled_for, r.sent_to, u.first_name || ' ' || u.last_name AS sent_to_name
      FROM issue_reminders r
      LEFT JOIN users u ON u.id = r.sent_to
      WHERE r.issue_id = ${issueId} AND r.project_id = ${projectId} AND r.company_id = ${companyId}
        AND r.scheduled_for IS NOT NULL AND r.sent_at IS NULL
      ORDER BY r.scheduled_for ASC
    `);
  }

  async cancelScheduledReminder(companyId: string, projectId: string, issueId: string, reminderId: string) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM issue_reminders
      WHERE id = ${reminderId} AND issue_id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
        AND sent_at IS NULL
    `);
    if (result.count === 0) throw new NotFoundException('No pending scheduled reminder found with that id.');
    return { message: 'Scheduled reminder cancelled.' };
  }
}
