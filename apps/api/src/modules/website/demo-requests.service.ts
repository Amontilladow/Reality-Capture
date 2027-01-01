import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OwnerAlertsService } from '../../common/alerts/owner-alerts.service';
import { DatabaseService } from '../../database/database.service';
import { PlatformOwnerService } from '../../common/platform-owner/platform-owner.service';
import { NotificationsService } from '../notifications/notifications.service';
import { errorMessage } from '../../common/exceptions/error-message';
import type { DemoRequestDto, DemoStatus, UpdateDemoRequestDto } from './dto/demo-request.dto';

export interface DemoRequestView {
  id: string; name: string; email: string; company: string; jobTitle: string | null; companySize: string | null;
  country: string | null; phone: string | null; interests: string[]; preferredTime: string | null; message: string | null;
  status: DemoStatus; ownerNotes: string | null; createdAt: string; updatedAt: string;
}

interface DemoRow {
  id: string; name: string; email: string; company: string; jobTitle: string | null; companySize: string | null;
  country: string | null; phone: string | null; interests: string[]; preferredTime: string | null; message: string | null;
  status: DemoStatus; ownerNotes: string | null; createdAt: Date; updatedAt: Date;
}

const toView = (r: DemoRow): DemoRequestView => ({
  ...r, interests: r.interests ?? [], createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString(),
});

const COLUMNS = `id, name, email, company, job_title, company_size, country, phone, interests, preferred_time, message,
  status, owner_notes, created_at, updated_at`;

/**
 * Demo requests from the public www.m4os.com/demo form.
 *
 * Stored in demo_requests and announced to the Platform Owner as an in-app notification (bell, live push and device
 * push). No email is sent from any domain: the owner reads and answers them in M4OS under Platform owner > Website.
 */
@Injectable()
export class DemoRequestsService {
  private readonly logger = new Logger(DemoRequestsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly owner: PlatformOwnerService,
    private readonly notifications: NotificationsService,
    private readonly alerts?: OwnerAlertsService,
  ) {}

  async create(dto: DemoRequestDto): Promise<{ id: string }> {
    const [row] = await this.db.withSystemBypass((sql) => sql<{ id: string }[]>`
      INSERT INTO demo_requests (name, email, company, job_title, company_size, country, phone, interests, preferred_time, message)
      VALUES (${dto.name}, ${dto.email.toLowerCase()}, ${dto.company}, ${dto.jobTitle ?? null}, ${dto.companySize ?? null},
              ${dto.country ?? null}, ${dto.phone ?? null}, ${dto.interests ?? []}::text[], ${dto.preferredTime ?? null},
              ${dto.message ?? null})
      RETURNING id`);
    await this.notifyOwners(row.id, dto);
    // No visitor details: the ntfy topic is not a private channel (see owner-alert.ts). They are in M4OS.
    this.alerts?.notify(`demo:${row.id}`, {
      title: 'New demo request',
      message: 'Someone asked for a demo on www.m4os.com. Details are under Platform owner > Website.',
      tags: ['wave'],
    });
    return { id: row.id };
  }

  /** Best effort: the request is already stored, so a notification failure never fails the visitor's form. */
  private async notifyOwners(id: string, dto: DemoRequestDto): Promise<number> {
    const emails = this.owner.ownerEmails;
    const companies = this.owner.ownerCompanyIds;
    if (emails.length === 0 || companies.length === 0) {
      this.logger.warn('Demo request stored, but no Platform Owner is configured to notify.');
      return 0;
    }
    let sent = 0;
    try {
      const owners = await this.db.withSystemBypass((sql) => sql<{ id: string; companyId: string }[]>`
        SELECT id, company_id FROM users
        WHERE lower(email) = ANY(${emails}::text[]) AND company_id = ANY(${companies}::uuid[])
          AND is_active = true AND email_verified = true`);
      const title = `Demo request: ${dto.name} (${dto.company})`.slice(0, 200);
      const body = [dto.jobTitle, dto.companySize ? `${dto.companySize} people` : null, dto.country, dto.preferredTime ? `Prefers ${dto.preferredTime}` : null]
        .filter(Boolean).join(' · ') || 'New request from the website demo form.';
      for (const o of owners) {
        try {
          await this.notifications.create(o.companyId, {
            userId: o.id, type: 'demo_request', title, body, resourceType: 'demo_request', resourceId: id,
            category: 'announcement', priority: 'high', inAppOnly: true,
          });
          sent += 1;
        } catch (err) {
          this.logger.warn(`Demo request ${id}: notifying owner ${o.id} failed: ${errorMessage(err)}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Demo request ${id}: owner lookup failed: ${errorMessage(err)}`);
    }
    return sent;
  }

  async list(): Promise<DemoRequestView[]> {
    const rows = await this.db.withSystemBypass((sql) => sql<DemoRow[]>`
      SELECT ${sql.unsafe(COLUMNS)} FROM demo_requests ORDER BY created_at DESC LIMIT 500`);
    return rows.map(toView);
  }

  async update(id: string, dto: UpdateDemoRequestDto, userId: string): Promise<DemoRequestView> {
    const [row] = await this.db.withSystemBypass((sql) => sql<DemoRow[]>`
      UPDATE demo_requests SET
        status = COALESCE(${dto.status ?? null}, status),
        owner_notes = CASE WHEN ${dto.ownerNotes !== undefined} THEN NULLIF(${dto.ownerNotes ?? ''}, '') ELSE owner_notes END,
        handled_by = ${userId}, updated_at = NOW()
      WHERE id = ${id}
      RETURNING ${sql.unsafe(COLUMNS)}`);
    if (!row) throw new NotFoundException({ code: 'DEMO_REQUEST_NOT_FOUND', message: 'No demo request found with that id.' });
    return toView(row);
  }
}
