import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../../../database/database.service';
import { EdarService } from './edar.service';

// The 24-hour engineering review SLA (Moe, 24 Dec 2026): reminder at 12 h, escalation at 20 h, overdue escalation at
// 24 h (the hours are the project's settings, counted on its working calendar when that is on). It concerns the FIRST
// engineering disposition (accept, assign, hold, close), so it stops the moment a reviewer acts. Each step is claimed
// with a conditional UPDATE, so a step is sent once even if two API instances run the job at the same minute.
// Backfilled drawings (no submission) have no SLA clock and are never chased.
@Injectable()
export class EdarSlaService {
  private readonly logger = new Logger(EdarSlaService.name);
  constructor(private readonly db: DatabaseService, private readonly edar: EdarService) {}

  @Cron('*/5 * * * *')
  async handleCron(): Promise<void> {
    try {
      const n = await this.runOnce();
      if (n > 0) this.logger.log(`EDAR SLA: sent ${n} reminder/escalation step(s).`);
    } catch (err) {
      this.logger.error('EDAR SLA check failed', err as Error);
    }
  }

  async runOnce(now: Date = new Date()): Promise<number> {
    const due = await this.db.withSystemBypass((sql) => sql<{ id: string; companyId: string; projectId: string }[]>`
      SELECT id, company_id, project_id FROM drawing_review_cycles
      WHERE closed_at IS NULL AND submitted_at IS NOT NULL AND first_disposition_at IS NULL
        AND ((reminder_due_at <= ${now} AND reminder_sent_at IS NULL)
          OR (escalation_due_at <= ${now} AND escalation_sent_at IS NULL)
          OR (sla_due_at <= ${now} AND overdue_sent_at IS NULL))`);
    let sent = 0;
    for (const c of due) {
      const steps = await this.db.withTenant(c.companyId, async (sql) => {
        const out: { step: 'reminder' | 'escalation' | 'overdue'; drawingId: string; number: string; rev: string; reviewerId: string | null; submittedBy: string | null }[] = [];
        for (const step of ['overdue', 'escalation', 'reminder'] as const) {
          const [r] = step === 'overdue'
            ? await sql`UPDATE drawing_review_cycles SET overdue_sent_at = now(), escalation_sent_at = coalesce(escalation_sent_at, now()), reminder_sent_at = coalesce(reminder_sent_at, now())
                WHERE id = ${c.id} AND overdue_sent_at IS NULL AND sla_due_at <= ${now} AND first_disposition_at IS NULL AND closed_at IS NULL RETURNING drawing_id, revision_id, responsible_reviewer_id, submitted_by`
            : step === 'escalation'
              ? await sql`UPDATE drawing_review_cycles SET escalation_sent_at = now(), reminder_sent_at = coalesce(reminder_sent_at, now())
                  WHERE id = ${c.id} AND escalation_sent_at IS NULL AND escalation_due_at <= ${now} AND first_disposition_at IS NULL AND closed_at IS NULL RETURNING drawing_id, revision_id, responsible_reviewer_id, submitted_by`
              : await sql`UPDATE drawing_review_cycles SET reminder_sent_at = now()
                  WHERE id = ${c.id} AND reminder_sent_at IS NULL AND reminder_due_at <= ${now} AND first_disposition_at IS NULL AND closed_at IS NULL RETURNING drawing_id, revision_id, responsible_reviewer_id, submitted_by`;
          if (r) {
            const [d] = await sql<{ drawingNumber: string; revisionNumber: string }[]>`
              SELECT d.drawing_number, rv.revision_number FROM site_drawings d JOIN site_drawing_revisions rv ON rv.id = ${r.revisionId as string} WHERE d.id = ${r.drawingId as string}`;
            await sql`INSERT INTO drawing_review_events (company_id, project_id, drawing_id, revision_id, cycle_id, action, detail)
              VALUES (${c.companyId}, ${c.projectId}, ${r.drawingId as string}, ${r.revisionId as string}, ${c.id}, ${'sla.' + step}, ${sql.json({ at: now.toISOString() })})`;
            out.push({ step, drawingId: r.drawingId as string, number: d?.drawingNumber ?? '', rev: d?.revisionNumber ?? '', reviewerId: (r.responsibleReviewerId as string | null) ?? null, submittedBy: (r.submittedBy as string | null) ?? null });
            break; // the most advanced step due wins; earlier ones are marked as covered
          }
        }
        return out;
      });
      for (const s of steps) {
        const to = await this.edar.slaRecipients(c.companyId, c.projectId, s.reviewerId, s.step !== 'reminder');
        const title = s.step === 'reminder'
          ? `Reminder: engineering review of ${s.number} Rev ${s.rev} (12 h elapsed)`
          : s.step === 'escalation'
            ? `Escalation: ${s.number} Rev ${s.rev} engineering review is due soon`
            : `Overdue: ${s.number} Rev ${s.rev} missed the engineering review SLA`;
        await this.edar.notifyUsers(c.companyId, c.projectId, s.step === 'overdue' ? [...to, s.submittedBy] : to, s.drawingId,
          `edar_review_${s.step}`, title, 'The consultant-approved drawing is waiting for the initial M4 engineering assessment.', null, s.step === 'reminder' ? 'normal' : s.step === 'escalation' ? 'high' : 'critical');
        sent += 1;
      }
    }
    return sent;
  }
}
