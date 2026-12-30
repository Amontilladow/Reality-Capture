import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { MessagingService } from '../messaging/messaging.service';
import { RfisService } from './rfis.service';
import type { UpsertRfiNoticeLetterDto } from './dto/upsert-rfi-notice-letter.dto';

/** rfi_notice_letters (migration 035). */
export interface RfiNoticeLetterRow {
  id: string; companyId: string; projectId: string; rfiId: string; recipientUserId: string; recipientTitle: string; body: string; additionalRfiIds: string[];
  status: 'draft' | 'shared'; sharedAt: Date | null; sharedBy: string | null; createdBy: string; createdAt: Date; updatedAt: Date;
}

// An RFI's cost/time notice letter: the draft, its sharing through internal
// messaging, and (through RfiExportService) its PDF, rendered by
// rfi-notice-letter-pdf.template.ts.
@Injectable()
export class RfiNoticeLettersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly messaging: MessagingService,
    private readonly rfis: RfisService,
  ) {}

  // "No letter yet" is a normal, expected state the frontend needs to
  // distinguish from an actual error; returns null rather than a 404,
  // unlike findOne()'s own not-found handling.
  async getNoticeLetter(companyId: string, projectId: string, rfiId: string): Promise<RfiNoticeLetterRow | null> {
    const [letter] = await this.db.withTenant(companyId, sql => sql<RfiNoticeLetterRow[]>`
      SELECT * FROM rfi_notice_letters
      WHERE (rfi_id = ${rfiId} OR ${rfiId}::uuid = ANY(additional_rfi_ids))
        AND project_id = ${projectId} AND company_id = ${companyId}
      LIMIT 1
    `);
    return letter ?? null;
  }

  // Create-or-update, gated on the RFI actually carrying a cost or time
  // impact (a notice letter with neither makes no sense as a document).
  // null/undefined impact levels (a pre-Phase-1 row that never got a
  // *_impact_level value) are treated the same as the explicit 'no' default.
  // The ON CONFLICT (rfi_id) DO UPDATE deliberately only touches
  // recipient_user_id/recipient_title/body/updated_at; status/shared_at/
  // shared_by are left alone so editing an already-shared letter's text
  // doesn't silently erase its sharing record.
  async upsertNoticeLetter(companyId: string, projectId: string, rfiId: string, userId: string, dto: UpsertRfiNoticeLetterDto): Promise<RfiNoticeLetterRow> {
    // A combined letter stays on the RFI it was first written for; opening it from a covered RFI edits it.
    const existing = await this.getNoticeLetter(companyId, projectId, rfiId);
    const primaryId = existing?.rfiId ?? rfiId;
    const covered = [...new Set(dto.additionalRfiIds ?? existing?.additionalRfiIds ?? [])].filter(id => id !== primaryId);

    // Every RFI named must be in this project, carry an impact, and not sit in another letter.
    for (const id of [primaryId, ...covered]) {
      const rfi = await this.rfis.findOne(companyId, projectId, id);
      if ((rfi.costImpactLevel ?? 'no') === 'no' && (rfi.timeImpactLevel ?? 'no') === 'no') {
        throw new BadRequestException('Only RFIs with a cost or time impact can have a notice letter.');
      }
      const other = await this.getNoticeLetter(companyId, projectId, id);
      if (other && other.rfiId !== primaryId) {
        throw new ConflictException(`RFI ${rfi.rfiNumber ?? id} already has a notice letter.`);
      }
    }

    const [letter] = await this.db.withTenant(companyId, sql => sql<RfiNoticeLetterRow[]>`
      INSERT INTO rfi_notice_letters (
        company_id, project_id, rfi_id, recipient_user_id, recipient_title, body, created_by, additional_rfi_ids
      ) VALUES (
        ${companyId}, ${projectId}, ${primaryId}, ${dto.recipientUserId}, ${dto.recipientTitle}, ${dto.body}, ${userId}, ${covered}::uuid[]
      )
      ON CONFLICT (rfi_id) DO UPDATE SET
        recipient_user_id = EXCLUDED.recipient_user_id,
        recipient_title    = EXCLUDED.recipient_title,
        body                = EXCLUDED.body,
        additional_rfi_ids  = EXCLUDED.additional_rfi_ids,
        updated_at          = NOW()
      RETURNING *
    `);
    return letter;
  }

  // Delivers the letter through the internal messaging feature; the
  // message landing in the recipient's inbox IS the audit trail proving it
  // was sent, so this is the sole "share" mechanism (no separate share log).
  // Re-sharing an already-shared letter is allowed (re-sends the message,
  // refreshes shared_at/shared_by) rather than blocked; simpler than
  // idempotency logic the spec doesn't ask for.
  async shareNoticeLetter(companyId: string, projectId: string, rfiId: string, userId: string): Promise<RfiNoticeLetterRow> {
    const letter = await this.getNoticeLetter(companyId, projectId, rfiId);
    if (!letter) throw new NotFoundException(`No notice letter exists yet for RFI ${rfiId}.`);

    const rfi = await this.rfis.findOne(companyId, projectId, rfiId);
    const subject = `Notice: RFI ${rfi.rfiNumber ?? rfi.id} — ${rfi.subject}`;

    await this.messaging.create(companyId, userId, {
      subject,
      body: letter.body,
      recipientUserIds: [letter.recipientUserId],
      projectId,
    });

    // RETURNING * here is the letter row, not the RFI.
    const [updated] = await this.db.withTenant(companyId, sql => sql<RfiNoticeLetterRow[]>`
      UPDATE rfi_notice_letters
      SET status = 'shared', shared_at = NOW(), shared_by = ${userId}
      WHERE id = ${letter.id}
      RETURNING *
    `);
    return updated;
  }
}
