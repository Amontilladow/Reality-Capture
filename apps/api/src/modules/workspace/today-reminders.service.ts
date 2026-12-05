import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WorkspaceService, type AgendaItem } from './workspace.service';
import { localNow } from './priority-rules';

/** Minutes since the epoch of a wall-clock date and HH:mm, so two local times can be subtracted. */
function wallMinutes(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi) / 60_000;
}

function addDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/**
 * Reminders for the Today board. Every five minutes, for each person who
 * turned reminders on (preferences.reminderLeadMinutes), a timed item that
 * starts within their lead time is sent through the normal notification
 * pipeline: in-app, then email and phone push according to their own
 * notification preferences. Items they already declined for the day, are
 * done, or have no start time are skipped. One row in today_reminders_sent
 * per item and start time keeps a reminder from going out twice.
 *
 * A reminder never goes out late: the window is (0, lead] minutes and the
 * schedule is every five, so it arrives between lead-5 and lead minutes
 * ahead.
 */
@Injectable()
export class TodayRemindersService {
  private readonly logger = new Logger(TodayRemindersService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly workspace: WorkspaceService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('*/5 * * * *')
  async handleCron() {
    try {
      const r = await this.run();
      if (r.sent > 0) this.logger.log(`Sent ${r.sent} Today reminder(s) to ${r.users} opted-in user(s).`);
    } catch (err) {
      this.logger.error('Today reminder run failed', err as Error);
    }
  }

  async run(now: Date = new Date()): Promise<{ users: number; sent: number }> {
    // Spans every company, so it runs under the system bypass like the other
    // reminder crons; each user is then handled inside their own tenant.
    const people = await this.db.withSystemBypass((sql) => sql`
      SELECT id, company_id, (preferences->>'reminderLeadMinutes')::int AS lead
      FROM users
      WHERE is_active = true
        AND jsonb_typeof(preferences->'reminderLeadMinutes') = 'number'
        AND (preferences->>'reminderLeadMinutes')::numeric > 0
    `);
    let sent = 0;
    for (const p of people) {
      try {
        sent += await this.remindUser(p.companyId as string, p.id as string, Number(p.lead), now);
      } catch (err) {
        this.logger.warn(`Today reminders failed for one user: ${(err as Error).message}`);
      }
    }
    // Housekeeping: a dedupe row is only needed until its item has passed.
    await this.db.withSystemBypass((sql) => sql`DELETE FROM today_reminders_sent WHERE sent_at < NOW() - INTERVAL '7 days'`);
    return { users: people.length, sent };
  }

  async remindUser(companyId: string, userId: string, lead: number, now: Date): Promise<number> {
    const tz = await this.workspace.resolveTimeZone(companyId, userId);
    const local = localNow(tz, now);
    const nowMin = wallMinutes(local.today, local.time);
    const tomorrow = addDay(local.today);
    const agenda = await this.workspace.agenda(companyId, userId, { from: local.today, to: tomorrow, tz });

    const due = agenda.items.filter((i: AgendaItem) => {
      if (i.done || !i.time) return false;
      const diff = wallMinutes(i.date, i.time) - nowMin;
      return diff > 0 && diff <= lead;
    });
    if (due.length === 0) return 0;

    const declined = await this.db.withTenant(companyId, (sql) => sql`
      SELECT item_key, to_char(local_date, 'YYYY-MM-DD') AS local_date
      FROM today_deferrals
      WHERE user_id = ${userId} AND undone_at IS NULL AND local_date BETWEEN ${local.today}::date AND ${tomorrow}::date
    `);
    const declinedSet = new Set(declined.map((r) => `${r.itemKey as string}|${r.localDate as string}`));

    let sent = 0;
    for (const item of due) {
      if (declinedSet.has(`${item.key}|${item.date}`)) continue;
      const first = await this.db.withTenant(companyId, (sql) => sql`
        INSERT INTO today_reminders_sent (company_id, user_id, item_key, local_date, local_time)
        VALUES (${companyId}, ${userId}, ${item.key}, ${item.date}::date, ${item.time as string})
        ON CONFLICT DO NOTHING
        RETURNING id
      `);
      if (first.length === 0) continue; // already reminded for this start time
      const minutes = wallMinutes(item.date, item.time as string) - nowMin;
      const where = [item.location, item.projectName].filter(Boolean).join(' · ');
      await this.notifications.create(companyId, {
        userId,
        type: 'today_reminder',
        title: `In ${minutes} min: ${item.title}`,
        body: [`${item.time}${item.endTime ? `–${item.endTime}` : ''}`, where].filter(Boolean).join(' · '),
        resourceType: item.source === 'event' ? null : item.source,
        resourceId: item.source === 'event' ? null : item.id,
        projectId: item.projectId,
        category: 'deadline',
        priority: 'normal',
        actionRequired: false,
      });
      sent++;
    }
    return sent;
  }
}
