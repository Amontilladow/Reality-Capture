import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../../database/database.service';
import { errorMessage } from '../../common/exceptions/error-message';
import { AmnexCommonService, reference } from './amnex-common.service';

/** Days past due after which an action is raised with the HSE leads. */
export const ESCALATE_AFTER_DAYS = 7;

interface Late { id: string; companyId: string; projectId: string; seq: number; title: string; assigneeId: string | null }

@Injectable()
export class AmnexRemindersService {
  private readonly logger = new Logger(AmnexRemindersService.name);

  constructor(private readonly db: DatabaseService, private readonly common: AmnexCommonService) {}

  /** Each action is claimed by the update that marks it, so two servers never tell the same person twice. */
  @Cron('23 * * * *')
  async sendOverdue(): Promise<void> {
    try {
      const late = await this.db.withSystemBypass((sql) => sql<Late[]>`
        UPDATE amnex_actions SET overdue_notified_at = NOW()
        WHERE status IN ('open', 'in_progress') AND due_date < CURRENT_DATE AND overdue_notified_at IS NULL AND assignee_id IS NOT NULL
        RETURNING id, company_id, project_id, seq, title, assignee_id`);
      for (const a of late) await this.tell(a, [a.assigneeId], 'is overdue', 'high');

      const escalate = await this.db.withSystemBypass((sql) => sql<Late[]>`
        UPDATE amnex_actions SET escalated_at = NOW()
        WHERE status IN ('open', 'in_progress') AND due_date < CURRENT_DATE - ${ESCALATE_AFTER_DAYS}::int AND escalated_at IS NULL
        RETURNING id, company_id, project_id, seq, title, assignee_id`);
      for (const a of escalate) {
        await this.tell(a, await this.common.leads(a.companyId, a.projectId), `is more than ${ESCALATE_AFTER_DAYS} days overdue`, 'critical');
      }
    } catch (error) {
      this.logger.warn(`AMNEX overdue reminders failed: ${errorMessage(error)}`);
    }
  }

  private tell(a: Late, to: (string | null)[], what: string, priority: 'high' | 'critical') {
    return this.common.notify(a.companyId, to, null, {
      type: 'amnex_action', title: `${reference('action', a.seq)} ${what}`, body: a.title, resourceType: 'amnex_action', resourceId: a.id,
      projectId: a.projectId, category: 'deadline', priority, actionRequired: true,
    });
  }
}
