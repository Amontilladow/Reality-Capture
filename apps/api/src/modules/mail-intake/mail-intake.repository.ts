import { Injectable } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { asJson, DatabaseService } from '../../database/database.service';
import { CredentialEncryptionService } from '../../common/crypto/credential-encryption.service';
import type { MailIntakeAddress, MailIntakeFile, MailIntakeItem, MailIntakeItemStatus, MailIntakeTarget } from './mail-intake.types';

export interface IntakeConnection {
  id: string; companyId: string; baseUrl: string; apiKey: string; webhookTokenHash: string;
  syncCursor: string | null; lastSyncAt: string | null; lastErrorCode: string | null;
}

export const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Constant-time comparison of a presented webhook token with the stored SHA-256. */
export function tokenMatches(presented: string, storedHash: string): boolean {
  if (!presented || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  return timingSafeEqual(Buffer.from(sha256(presented), 'hex'), Buffer.from(storedHash, 'hex'));
}

// The single place the mail_intake_* tables are read or written. Every query runs inside the caller's tenant
// (RLS on company_id) and also filters on company_id.
@Injectable()
export class MailIntakeRepository {
  constructor(private readonly db: DatabaseService, private readonly enc: CredentialEncryptionService) {}

  async getConnection(companyId: string): Promise<IntakeConnection | null> {
    const [r] = await this.db.withTenant(companyId, (sql) => sql<Array<Record<string, string | null>>>`
      SELECT id, company_id, base_url, api_key_ciphertext, api_key_iv, api_key_auth_tag, webhook_token_hash, sync_cursor, last_sync_at, last_error_code
      FROM mail_intake_connections WHERE company_id = ${companyId}`);
    if (!r) return null;
    return {
      id: r.id!, companyId: r.companyId!, baseUrl: r.baseUrl!, webhookTokenHash: r.webhookTokenHash!,
      apiKey: this.enc.decrypt({ ciphertext: r.apiKeyCiphertext!, iv: r.apiKeyIv!, authTag: r.apiKeyAuthTag! }),
      syncCursor: r.syncCursor ?? null, lastSyncAt: r.lastSyncAt ?? null, lastErrorCode: r.lastErrorCode ?? null,
    };
  }

  /** Creates or replaces the connection. A new API key or token replaces the old one; the cursor restarts at `cursor`. */
  async saveConnection(companyId: string, userId: string, c: { baseUrl: string; apiKey: string; webhookTokenHash: string; cursor: string | null }): Promise<void> {
    const k = this.enc.encrypt(c.apiKey);
    await this.db.withTenant(companyId, (sql) => sql`
      INSERT INTO mail_intake_connections (company_id, base_url, api_key_ciphertext, api_key_iv, api_key_auth_tag, webhook_token_hash, sync_cursor, created_by)
      VALUES (${companyId}, ${c.baseUrl}, ${k.ciphertext}, ${k.iv}, ${k.authTag}, ${c.webhookTokenHash}, ${c.cursor}, ${userId})
      ON CONFLICT (company_id) DO UPDATE SET
        base_url = EXCLUDED.base_url, api_key_ciphertext = EXCLUDED.api_key_ciphertext, api_key_iv = EXCLUDED.api_key_iv,
        api_key_auth_tag = EXCLUDED.api_key_auth_tag, webhook_token_hash = EXCLUDED.webhook_token_hash, sync_cursor = EXCLUDED.sync_cursor,
        last_error_code = NULL, last_error_at = NULL, updated_at = NOW()`);
  }

  async deleteConnection(companyId: string): Promise<boolean> {
    const rows = await this.db.withTenant(companyId, (sql) => sql`DELETE FROM mail_intake_connections WHERE company_id = ${companyId} RETURNING id`);
    return rows.length > 0;
  }

  async recordSync(companyId: string, cursor: string | null, errorCode: string | null): Promise<void> {
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_intake_connections SET
        sync_cursor = COALESCE(${cursor}, sync_cursor), last_sync_at = NOW(),
        last_error_code = ${errorCode}, last_error_at = CASE WHEN ${errorCode}::text IS NULL THEN NULL ELSE NOW() END, updated_at = NOW()
      WHERE company_id = ${companyId}`);
  }

  async listAddresses(companyId: string): Promise<MailIntakeAddress[]> {
    return this.db.withTenant(companyId, (sql) => sql<MailIntakeAddress[]>`
      SELECT a.id, a.project_id, p.name AS project_name, a.address, a.target, a.document_category, a.rfi_discipline,
        a.file_as_user_id, NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS file_as_user_name,
        a.alert_role, a.allowed_sender_domains, a.is_active, a.created_at
      FROM mail_intake_addresses a
      LEFT JOIN projects p ON p.id = a.project_id
      LEFT JOIN users u ON u.id = a.file_as_user_id
      WHERE a.company_id = ${companyId} ORDER BY a.address`);
  }

  async getAddress(companyId: string, id: string): Promise<MailIntakeAddress | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [r] = await this.db.withTenant(companyId, (sql) => sql<MailIntakeAddress[]>`
      SELECT id, project_id, address, target, document_category, rfi_discipline, file_as_user_id, alert_role, allowed_sender_domains, is_active
      FROM mail_intake_addresses WHERE id = ${id} AND company_id = ${companyId}`);
    return r ?? null;
  }

  async createAddress(companyId: string, userId: string, a: Omit<MailIntakeAddress, 'id' | 'isActive'> & { isActive?: boolean }): Promise<string> {
    const [row] = await this.db.withTenant(companyId, (sql) => sql<{ id: string }[]>`
      INSERT INTO mail_intake_addresses (company_id, project_id, address, target, document_category, rfi_discipline, file_as_user_id, alert_role, allowed_sender_domains, is_active, created_by)
      VALUES (${companyId}, ${a.projectId}, ${a.address.toLowerCase()}, ${a.target}, ${a.documentCategory}, ${a.rfiDiscipline}, ${a.fileAsUserId},
        ${a.alertRole}, ${a.allowedSenderDomains}, ${a.isActive ?? true}, ${userId})
      RETURNING id`);
    return row.id;
  }

  async setAddressActive(companyId: string, id: string, isActive: boolean): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_intake_addresses SET is_active = ${isActive}, updated_at = NOW() WHERE id = ${id} AND company_id = ${companyId} RETURNING id`);
    return rows.length > 0;
  }

  async deleteAddress(companyId: string, id: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    const rows = await this.db.withTenant(companyId, (sql) => sql`DELETE FROM mail_intake_addresses WHERE id = ${id} AND company_id = ${companyId} RETURNING id`);
    return rows.length > 0;
  }

  /** Project, user and role checks for a new address: all must belong to the caller's company. */
  async projectAndUserInCompany(companyId: string, projectId: string, userId: string): Promise<{ project: boolean; user: boolean }> {
    const [r] = await this.db.withTenant(companyId, (sql) => sql<{ project: boolean; user: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM projects WHERE id = ${projectId} AND company_id = ${companyId}) AS project,
             EXISTS (SELECT 1 FROM users WHERE id = ${userId} AND company_id = ${companyId} AND is_active = TRUE) AS "user"`);
    return r ?? { project: false, user: false };
  }

  /**
   * Claims a received message: inserts its row in 'processing', or returns null when the message was already
   * claimed (a repeated webhook, two syncs at once). This is what makes filing exactly-once.
   */
  async claimMessage(companyId: string, m: { messageId: number; threadId: number | null; fromAddress: string; fromName: string | null; subject: string; receivedAt: Date }): Promise<string | null> {
    const rows = await this.db.withTenant(companyId, (sql) => sql<{ id: string }[]>`
      INSERT INTO mail_intake_items (company_id, openinbox_message_id, openinbox_thread_id, from_address, from_name, subject, received_at, status)
      VALUES (${companyId}, ${m.messageId}, ${m.threadId}, ${m.fromAddress.slice(0, 320)}, ${m.fromName?.slice(0, 255) ?? null}, ${m.subject.slice(0, 998)}, ${m.receivedAt}, 'processing')
      ON CONFLICT (company_id, openinbox_message_id) DO NOTHING
      RETURNING id`);
    return rows[0]?.id ?? null;
  }

  async finishItem(companyId: string, id: string, f: {
    status: MailIntakeItemStatus; addressId?: string | null; projectId?: string | null; target?: MailIntakeTarget | null;
    resourceType?: string | null; resourceId?: string | null; parentItemId?: string | null; files?: MailIntakeFile[]; bodyText?: string | null; errorCode?: string | null;
  }): Promise<void> {
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_intake_items SET
        status = ${f.status}, address_id = ${f.addressId ?? null}, project_id = ${f.projectId ?? null}, target = ${f.target ?? null},
        resource_type = ${f.resourceType ?? null}, resource_id = ${f.resourceId ?? null}, parent_item_id = ${f.parentItemId ?? null},
        files = ${sql.json(asJson(f.files ?? []))}, body_text = ${f.bodyText ?? null}, error_code = ${f.errorCode ?? null}, updated_at = NOW()
      WHERE id = ${id} AND company_id = ${companyId}`);
  }

  /** The earlier filed item of the same OpenInbox conversation, on the same project: a reply attaches to it. */
  async findThreadParent(companyId: string, threadId: number, projectId: string, excludeId: string): Promise<MailIntakeItem | null> {
    const [r] = await this.db.withTenant(companyId, (sql) => sql<MailIntakeItem[]>`
      SELECT * FROM mail_intake_items
      WHERE company_id = ${companyId} AND openinbox_thread_id = ${threadId} AND project_id = ${projectId} AND id <> ${excludeId}
        AND parent_item_id IS NULL AND status IN ('filed', 'pending_review', 'registered')
      ORDER BY received_at ASC LIMIT 1`);
    return r ?? null;
  }

  async findRfiByNumber(companyId: string, projectId: string, rfiNumber: string): Promise<string | null> {
    const [r] = await this.db.withTenant(companyId, (sql) => sql<{ id: string }[]>`
      SELECT id FROM rfis WHERE company_id = ${companyId} AND project_id = ${projectId} AND UPPER(rfi_number) = ${rfiNumber} LIMIT 1`);
    return r?.id ?? null;
  }

  async findSnagByNumber(companyId: string, projectId: string, snagNumber: string): Promise<string | null> {
    const [r] = await this.db.withTenant(companyId, (sql) => sql<{ id: string }[]>`
      SELECT id FROM snag_items WHERE company_id = ${companyId} AND project_id = ${projectId} AND UPPER(snag_number) = ${snagNumber} LIMIT 1`);
    return r?.id ?? null;
  }

  /** Active project members whose company role is `role`, or that role's company users when none is on the project. */
  async usersWithRole(companyId: string, projectId: string, role: string): Promise<string[]> {
    const rows = await this.db.withTenant(companyId, (sql) => sql<{ id: string; onProject: boolean }[]>`
      SELECT u.id, EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = ${projectId} AND pm.user_id = u.id) AS on_project
      FROM users u WHERE u.company_id = ${companyId} AND u.is_active = TRUE AND u.company_role::text = ${role}
      ORDER BY u.id LIMIT 50`);
    const onProject = rows.filter((r) => r.onProject).map((r) => r.id);
    return onProject.length ? onProject : rows.map((r) => r.id);
  }

  async listItems(companyId: string, f: { status?: MailIntakeItemStatus; limit: number }): Promise<MailIntakeItem[]> {
    return this.db.withTenant(companyId, (sql) => sql<MailIntakeItem[]>`
      SELECT i.*, p.name AS project_name FROM mail_intake_items i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.company_id = ${companyId} ${f.status ? sql`AND i.status = ${f.status}` : sql``}
      ORDER BY i.created_at DESC LIMIT ${f.limit}`);
  }

  async getItem(companyId: string, id: string): Promise<MailIntakeItem | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [r] = await this.db.withTenant(companyId, (sql) => sql<MailIntakeItem[]>`SELECT * FROM mail_intake_items WHERE id = ${id} AND company_id = ${companyId}`);
    return r ?? null;
  }

  async updateItemFiles(companyId: string, id: string, files: MailIntakeFile[], status: MailIntakeItemStatus): Promise<void> {
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_intake_items SET files = ${sql.json(asJson(files))}, status = ${status}, updated_at = NOW() WHERE id = ${id} AND company_id = ${companyId}`);
  }
}
