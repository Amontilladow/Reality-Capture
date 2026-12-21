import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { isValidTimeZone } from './priority-rules';
import { isReminderDue, reminderKey } from './task-reminder-rules';
import { errorMessage } from '../../common/exceptions/error-message';

const DEFAULT_TIME_ZONE = 'Asia/Dubai';

// Sends the reminder a personal task or reminder asks for ("remind me N minutes before"; user_tasks.remind_minutes,
// migration 112). Nothing sent these before: the column was stored and never read. Delivery goes through
// NotificationsService, so the person gets the in-app notification, a browser/phone push, and an email when their own
// notification preferences allow it; the same channels and rules as every other notification.
//
// The scan spans every company, so it runs under withSystemBypass(); each send is made under that company's own
// tenant. A reminder is claimed with a conditional UPDATE before it is sent, so two overlapping runs cannot send it twice.
@Injectable()
export class TaskReminderService {
  private readonly logger = new Logger(TaskReminderService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('* * * * *')
  async handleCron(): Promise<void> {
    try {
      const r = await this.fireDueReminders(new Date());
      if (r.sent > 0) this.logger.log(`Sent ${r.sent} task reminder(s) (${r.checked} candidate(s)).`);
    } catch (err) {
      this.logger.error('Task reminder check failed', err as Error);
    }
  }

  async fireDueReminders(now: Date): Promise<{ checked: number; sent: number }> {
    // Only open items that ask for a reminder and are due within a day either side of now (a wide window for time zones).
    const rows = await this.db.withSystemBypass((sql) => sql`
      SELECT t.id, t.company_id, t.user_id, t.project_id, t.kind, t.title, t.linked_type,
             to_char(t.due_date, 'YYYY-MM-DD') AS due_date, to_char(t.due_time, 'HH24:MI') AS due_time,
             t.remind_minutes, t.reminded_for, u.preferences->>'timezone' AS user_time_zone
      FROM user_tasks t
      JOIN users u ON u.id = t.user_id AND u.is_active = true
      WHERE t.remind_minutes IS NOT NULL AND t.status <> 'done' AND t.due_date IS NOT NULL
        AND t.due_date BETWEEN (CURRENT_DATE - 2) AND (CURRENT_DATE + 2)
    `);

    let sent = 0;
    for (const r of rows) {
      const tz = isValidTimeZone(r.userTimeZone) ? (r.userTimeZone as string) : DEFAULT_TIME_ZONE;
      const dueDate = r.dueDate as string;
      const dueTime = (r.dueTime as string | null) ?? null;
      const candidate = { dueDate, dueTime, remindMinutes: Number(r.remindMinutes), remindedFor: (r.remindedFor as string | null) ?? null, timeZone: tz };
      if (!isReminderDue(candidate, now)) continue;

      const key = reminderKey(dueDate, dueTime);
      const companyId = r.companyId as string;
      const claimed = await this.db.withTenant(companyId, (sql) => sql`
        UPDATE user_tasks SET reminded_for = ${key}
        WHERE id = ${r.id as string} AND company_id = ${companyId} AND reminded_for IS DISTINCT FROM ${key}
        RETURNING id
      `);
      if (claimed.length === 0) continue; // another run got there first

      try {
        await this.notifications.create(companyId, {
          userId: r.userId as string,
          type: 'task_reminder',
          title: `${r.kind === 'reminder' ? 'Reminder' : 'Task due'}: ${r.title as string}`,
          body: dueTime ? `Due ${dueDate} at ${dueTime}` : `Due ${dueDate}`,
          resourceType: 'user_task',
          resourceId: r.id as string,
          projectId: (r.projectId as string | null) ?? undefined,
          category: 'deadline',
          priority: 'high',
          actionRequired: true,
        });
        sent++;
      } catch (err) {
        this.logger.warn(`Reminder for task ${r.id as string} was claimed but could not be delivered: ${errorMessage(err)}`);
      }
    }
    return { checked: rows.length, sent };
  }
}
