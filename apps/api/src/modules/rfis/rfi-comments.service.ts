import { Injectable } from '@nestjs/common';
import type { ProjectOrganizationSlot } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RfisService } from './rfis.service';
import { writeRfiAudit, type ExternalActorAttribution } from './rfi-audit';
import type { AddRfiCommentDto } from './dto/add-rfi-comment.dto';

/** rfi_comments (migration 028). */
export interface RfiCommentRow {
  id: string; rfiId: string; companyId: string; userId: string; organizationSlot: ProjectOrganizationSlot | null; body: string; createdAt: Date;
}

// RFI clarification comments. Both methods call RfisService.findOne() first,
// so the RFI must belong to the route's project.
@Injectable()
export class RfiCommentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly rfis: RfisService,
  ) {}

  // externalActor: present only when called through an rfi_external_access
  // link (RfiExternalAccessService), which also builds `dto.organizationSlot`
  // from that link's own row rather than trusting any value an external
  // caller could otherwise claim; see that service's commentExternal().
  async addComment(companyId: string, projectId: string, rfiId: string, userId: string, dto: AddRfiCommentDto, externalActor?: ExternalActorAttribution): Promise<RfiCommentRow> {
    const rfi = await this.rfis.findOne(companyId, projectId, rfiId);

    const [comment] = await this.db.withTenant(companyId, sql => sql<RfiCommentRow[]>`
      INSERT INTO rfi_comments (rfi_id, company_id, user_id, organization_slot, body)
      VALUES (${rfiId}, ${companyId}, ${userId}, ${dto.organizationSlot ?? null}, ${dto.body})
      RETURNING *
    `);

    await writeRfiAudit(
      this.db, companyId, projectId, userId, rfiId, rfi.subject, 'rfi.comment_added',
      { previousValue: null, newValue: dto.body },
      externalActor ? { commentId: comment.id, externalActor } : { commentId: comment.id },
    );

    // Notify created_by + assigned_to, deduped; same person (and never
    // the commenter themself) only gets notified once.
    const recipients = new Set<string>();
    if (rfi.createdBy && rfi.createdBy !== userId) recipients.add(rfi.createdBy);
    if (rfi.assignedTo && rfi.assignedTo !== userId) recipients.add(rfi.assignedTo);

    for (const recipientId of recipients) {
      await this.notifications.create(companyId, {
        userId: recipientId,
        type: 'rfi_comment_added',
        title: `New comment on RFI ${rfi.rfiNumber}: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'normal',
      });
    }

    return comment;
  }

  async getComments(companyId: string, projectId: string, rfiId: string): Promise<(RfiCommentRow & { userName: string | null })[]> {
    // The RFI must belong to this project.
    await this.rfis.findOne(companyId, projectId, rfiId);
    return this.db.withTenant(companyId, sql => sql<(RfiCommentRow & { userName: string | null })[]>`
      SELECT c.*, u.first_name || ' ' || u.last_name AS user_name
      FROM rfi_comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.rfi_id = ${rfiId} AND c.company_id = ${companyId}
      ORDER BY c.created_at ASC
    `);
  }
}
