import { Injectable, NotFoundException, ConflictException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import type { CreateTodayDeferralDto } from './dto/today-deferral.dto';

export interface TodayDeferral {
  id: string;
  itemKey: string;
  source: string;
  itemId: string;
  localDate: string;
  reason: string | null;
  newDate: string | null;
  createdAt: string;
}

/**
 * "Can't make it" on the Today board. A deferral is the user's own decision
 * about their own day. It never touches an external calendar. Only a
 * personal task given a new date also has its due date moved (the previous
 * one is kept so an undo puts it back).
 */
@Injectable()
export class TodayDeferralsService {
  constructor(private readonly db: DatabaseService) {}

  async list(companyId: string, userId: string, date: string): Promise<TodayDeferral[]> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      SELECT id, item_key, source, item_id, to_char(local_date, 'YYYY-MM-DD') AS local_date, reason,
             to_char(new_date, 'YYYY-MM-DD') AS new_date, created_at
      FROM today_deferrals
      WHERE user_id = ${userId} AND company_id = ${companyId} AND local_date = ${date}::date AND undone_at IS NULL
      ORDER BY created_at`);
    return rows as unknown as TodayDeferral[];
  }

  async create(companyId: string, userId: string, dto: CreateTodayDeferralDto): Promise<TodayDeferral> {
    return this.db.withTenant(companyId, async (sql) => {
      const [existing] = await sql`
        SELECT id FROM today_deferrals
        WHERE user_id = ${userId} AND item_key = ${dto.itemKey} AND local_date = ${dto.date}::date AND undone_at IS NULL`;
      if (existing) throw new ConflictException('Already deferred');

      let previous: string | null = null;
      if (dto.newDate && dto.source === 'task') {
        const [task] = await sql`
          SELECT to_char(due_date, 'YYYY-MM-DD') AS due_date, (assigned_by IS NOT NULL AND assigned_by <> user_id) AS received FROM user_tasks
          WHERE id = ${dto.itemId}::uuid AND company_id = ${companyId} AND user_id = ${userId}`;
        if (!task) throw new NotFoundException('Task not found');
        // The due date of a task someone gave you is theirs to move (owner, 23 Dec 2026): say so in your answer instead.
        if (task.received) throw new ForbiddenException({ code: 'TASK_ASSIGNED_BY_OTHER', message: 'This task was assigned to you, so only the person who assigned it can move its date. Post your answer on the task instead.' });
        previous = (task.dueDate as string | null) ?? null;
        await sql`
          UPDATE user_tasks SET due_date = ${dto.newDate}::date, updated_at = NOW()
          WHERE id = ${dto.itemId}::uuid AND company_id = ${companyId} AND user_id = ${userId}`;
      }
      const [row] = await sql`
        INSERT INTO today_deferrals (company_id, user_id, item_key, source, item_id, local_date, reason, new_date, previous_due_date)
        VALUES (${companyId}, ${userId}, ${dto.itemKey}, ${dto.source}, ${dto.itemId}, ${dto.date}::date,
                ${dto.reason?.trim() || null}, ${dto.newDate && dto.source === 'task' ? dto.newDate : null}::date, ${previous}::date)
        RETURNING id, item_key, source, item_id, to_char(local_date, 'YYYY-MM-DD') AS local_date, reason,
                  to_char(new_date, 'YYYY-MM-DD') AS new_date, created_at`;
      return row as unknown as TodayDeferral;
    });
  }

  async undo(companyId: string, userId: string, id: string): Promise<{ id: string }> {
    return this.db.withTenant(companyId, async (sql) => {
      const [row] = await sql`
        SELECT id, source, item_id, to_char(new_date, 'YYYY-MM-DD') AS new_date,
               to_char(previous_due_date, 'YYYY-MM-DD') AS previous_due_date
        FROM today_deferrals
        WHERE id = ${id} AND user_id = ${userId} AND company_id = ${companyId} AND undone_at IS NULL`;
      if (!row) throw new NotFoundException('Deferral not found');
      if (row.source === 'task' && row.newDate) {
        // Put the due date back only if nobody has changed it since.
        await sql`
          UPDATE user_tasks SET due_date = ${(row.previousDueDate as string | null) ?? null}::date, updated_at = NOW()
          WHERE id = ${row.itemId as string}::uuid AND company_id = ${companyId} AND user_id = ${userId}
            AND due_date = ${row.newDate as string}::date`;
      }
      await sql`UPDATE today_deferrals SET undone_at = NOW() WHERE id = ${id}`;
      return { id };
    });
  }
}
