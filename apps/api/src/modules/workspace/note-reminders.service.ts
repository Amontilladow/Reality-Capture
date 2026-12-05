import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';

/** A reminder still goes out up to this long after the due time (a restart or a late tick must not drop it). */
const GRACE_MS = 5 * 60_000;

/**
 * Sticky-note reminders. A note (a personal user_tasks row) with a due time
 * and a reminder ("remind me N minutes before") produces one in-app
 * notification, and a browser or phone push if the person switched push on,
 * when it comes due. Nothing else: it never emails and never uses WhatsApp
 * (a 'normal', not-action-required notification does neither), and it reads
 * only the person's own notes, so it makes no calls to any other service.
 *
 * reminded_for holds the due date and time a reminder was last sent for, so
 * each due time is reminded once, and moving a note to a new time reminds
 * again. The due time is read in the person's saved time zone (UTC if they
 * have none; the app saves the browser's zone when a reminder is first set).
 */
@Injectable()
export class NoteRemindersService {
  private readonly logger = new Logger(NoteRemindersService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('* * * * *')
  async handleCron() {
    try {
      const sent = await this.run();
      if (sent > 0) this.logger.log(`Sent ${sent} note reminder(s).`);
    } catch (err) {
      this.logger.error('Note reminder run failed', err as Error);
    }
  }

  async run(now: Date = new Date()): Promise<number> {
    // Spans every company, so it reads under the system bypass like the other
    // reminder crons; each reminder is then claimed and sent in its own tenant.
    const candidates = await this.db.withSystemBypass((sql) => sql`
      SELECT t.id, t.company_id, t.user_id, t.project_id, t.title, t.remind_minutes,
             to_char(t.due_date, 'YYYY-MM-DD') AS due_date, to_char(t.due_time, 'HH24:MI') AS due_time,
             (t.due_date + t.due_time) AT TIME ZONE COALESCE(NULLIF(u.preferences->>'timezone', ''), 'UTC') AS due_at
      FROM user_tasks t
      JOIN users u ON u.id = t.user_id AND u.is_active = true
      WHERE t.remind_minutes IS NOT NULL AND t.status <> 'done'
        AND t.due_date IS NOT NULL AND t.due_time IS NOT NULL
        AND t.due_date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 2
        AND t.reminded_for IS DISTINCT FROM (to_char(t.due_date, 'YYYY-MM-DD') || ' ' || to_char(t.due_time, 'HH24:MI'))
    `);

    let sent = 0;
    for (const n of candidates) {
      const untilDue = new Date(n.dueAt as Date).getTime() - now.getTime();
      const lead = Number(n.remindMinutes) * 60_000;
      if (untilDue > lead || untilDue < -GRACE_MS) continue;
      const companyId = n.companyId as string;
      const stamp = `${n.dueDate as string} ${n.dueTime as string}`;
      try {
        const claimed = await this.db.withTenant(companyId, (sql) => sql`
          UPDATE user_tasks SET reminded_for = ${stamp}
          WHERE id = ${n.id as string} AND company_id = ${companyId} AND status <> 'done'
            AND reminded_for IS DISTINCT FROM ${stamp}
          RETURNING id
        `);
        if (claimed.length === 0) continue; // another tick got there first, or it was just completed
        const minutes = Math.max(Math.ceil(untilDue / 60_000), 0);
        await this.notifications.create(companyId, {
          userId: n.userId as string,
          type: 'note_reminder',
          title: minutes > 0 ? `In ${minutes} min: ${n.title as string}` : `Due now: ${n.title as string}`,
          body: `Sticky note · ${n.dueTime as string}`,
          projectId: (n.projectId as string | null) ?? null,
          category: 'deadline',
          priority: 'normal',
          actionRequired: false,
        });
        sent++;
      } catch (err) {
        this.logger.warn(`Note reminder failed for one note: ${(err as Error).message}`);
      }
    }
    return sent;
  }
}
