import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { CredentialEncryptionService, type EncryptedCredential } from '../../common/crypto/credential-encryption.service';
import type { ImapAccountConfig, MailAccountPublic, MailProviderKind } from './mail.types';

interface Row {
  id: string; userId: string; provider: MailProviderKind; email: string; label: string | null;
  config: ImapAccountConfig | null; tokenExpiresAt: string | null;
  lastErrorCode: string | null; lastUsedAt: string | null; createdAt: string;
  secretCiphertext: string; secretIv: string; secretAuthTag: string;
  refreshCiphertext: string | null; refreshIv: string | null; refreshAuthTag: string | null;
}

export interface OwnedAccount {
  id: string; provider: MailProviderKind; email: string; label: string | null;
  config: ImapAccountConfig | null; secret: string; refreshToken: string | null; tokenExpiresAt: string | null;
}

export interface NewAccount {
  provider: MailProviderKind; email: string; label?: string | null; config?: ImapAccountConfig | null;
  secret: string; refreshToken?: string | null; tokenExpiresAt?: string | null; scopes?: string | null;
}

// The single place mail_accounts is read or written. Every read of one
// account is scoped by (id AND user_id) inside the caller's tenant: the
// account id from a request is never trusted on its own. There is no
// admin or cross-user accessor by design.
/**
 * Rows written before 11 Dec 2026 stored the IMAP settings as a JSON *string* inside the jsonb column
 * (the value was stringified and then serialised again), so postgres.js hands back a string. Accept both.
 */
export function normalizeConfig(v: unknown): ImapAccountConfig | null {
  if (v == null) return null;
  if (typeof v === 'string') { try { return JSON.parse(v) as ImapAccountConfig; } catch { return null; } }
  return v as ImapAccountConfig;
}

@Injectable()
export class MailAccountsService {
  constructor(private readonly db: DatabaseService, private readonly enc: CredentialEncryptionService) {}

  async create(companyId: string, userId: string, a: NewAccount): Promise<string> {
    const s = this.enc.encrypt(a.secret);
    const r = a.refreshToken ? this.enc.encrypt(a.refreshToken) : null;
    const [row] = await this.db.withTenant(companyId, (sql) => sql`
      INSERT INTO mail_accounts (
        company_id, user_id, provider, email, label, config, scopes,
        secret_ciphertext, secret_iv, secret_auth_tag,
        refresh_ciphertext, refresh_iv, refresh_auth_tag, token_expires_at)
      VALUES (
        ${companyId}, ${userId}, ${a.provider}, ${a.email.toLowerCase()}, ${a.label ?? null},
        ${a.config ? sql.json(a.config as never) : null}::jsonb, ${a.scopes ?? null},
        ${s.ciphertext}, ${s.iv}, ${s.authTag},
        ${r?.ciphertext ?? null}, ${r?.iv ?? null}, ${r?.authTag ?? null}, ${a.tokenExpiresAt ?? null})
      ON CONFLICT (user_id, email) DO UPDATE SET
        provider = EXCLUDED.provider, label = EXCLUDED.label, config = EXCLUDED.config, scopes = EXCLUDED.scopes,
        secret_ciphertext = EXCLUDED.secret_ciphertext, secret_iv = EXCLUDED.secret_iv, secret_auth_tag = EXCLUDED.secret_auth_tag,
        refresh_ciphertext = EXCLUDED.refresh_ciphertext, refresh_iv = EXCLUDED.refresh_iv, refresh_auth_tag = EXCLUDED.refresh_auth_tag,
        token_expires_at = EXCLUDED.token_expires_at, last_error_code = NULL, last_error_at = NULL, updated_at = NOW()
      RETURNING id`);
    return (row as unknown as { id: string }).id;
  }

  async listForUser(companyId: string, userId: string): Promise<MailAccountPublic[]> {
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      SELECT id, provider, email, label, last_error_code, last_used_at, created_at
      FROM mail_accounts WHERE user_id = ${userId} ORDER BY created_at`);
    return (rows as unknown as Array<Row>).map((r) => ({
      id: r.id, provider: r.provider, email: r.email, label: r.label,
      status: !r.lastErrorCode ? 'connected' : (r.lastErrorCode === 'invalid_grant' || r.lastErrorCode === 'auth_failed') ? 'authorization_required' : 'error',
      lastUsedAt: r.lastUsedAt, createdAt: r.createdAt,
    }));
  }

  /** 404 (never 403) for an id that is not this user's: existence of other users' accounts is not revealed. */
  async getOwned(companyId: string, userId: string, accountId: string): Promise<OwnedAccount> {
    if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw new NotFoundException('Mail account not found.');
    const [row] = await this.db.withTenant(companyId, (sql) => sql`
      SELECT id, user_id, provider, email, label, config, token_expires_at,
        secret_ciphertext, secret_iv, secret_auth_tag, refresh_ciphertext, refresh_iv, refresh_auth_tag
      FROM mail_accounts WHERE id = ${accountId} AND user_id = ${userId}`);
    if (!row) throw new NotFoundException('Mail account not found.');
    const r = row as unknown as Row;
    return {
      id: r.id, provider: r.provider, email: r.email, label: r.label, config: normalizeConfig(r.config),
      secret: this.enc.decrypt(this.cred(r.secretCiphertext, r.secretIv, r.secretAuthTag)),
      refreshToken: r.refreshCiphertext ? this.enc.decrypt(this.cred(r.refreshCiphertext, r.refreshIv!, r.refreshAuthTag!)) : null,
      tokenExpiresAt: r.tokenExpiresAt,
    };
  }

  async updateTokens(companyId: string, userId: string, accountId: string, accessToken: string, refreshToken: string | undefined, expiresAt: string): Promise<void> {
    const a = this.enc.encrypt(accessToken);
    if (refreshToken) {
      const r = this.enc.encrypt(refreshToken);
      await this.db.withTenant(companyId, (sql) => sql`
        UPDATE mail_accounts SET secret_ciphertext = ${a.ciphertext}, secret_iv = ${a.iv}, secret_auth_tag = ${a.authTag},
          refresh_ciphertext = ${r.ciphertext}, refresh_iv = ${r.iv}, refresh_auth_tag = ${r.authTag},
          token_expires_at = ${expiresAt}, last_error_code = NULL, last_error_at = NULL, updated_at = NOW()
        WHERE id = ${accountId} AND user_id = ${userId}`);
      return;
    }
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_accounts SET secret_ciphertext = ${a.ciphertext}, secret_iv = ${a.iv}, secret_auth_tag = ${a.authTag},
        token_expires_at = ${expiresAt}, last_error_code = NULL, last_error_at = NULL, updated_at = NOW()
      WHERE id = ${accountId} AND user_id = ${userId}`);
  }

  // Only a short code is stored, never a provider error body.
  async recordError(companyId: string, userId: string, accountId: string, code: string): Promise<void> {
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_accounts SET last_error_code = ${code}, last_error_at = NOW() WHERE id = ${accountId} AND user_id = ${userId}`);
  }

  async touch(companyId: string, userId: string, accountId: string): Promise<void> {
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE mail_accounts SET last_used_at = NOW(), last_error_code = NULL, last_error_at = NULL WHERE id = ${accountId} AND user_id = ${userId}`);
  }

  /** Deletes the stored credentials, which is what invalidates M4OS's access. Returns false when the account is not the caller's. */
  async remove(companyId: string, userId: string, accountId: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(accountId)) return false;
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      DELETE FROM mail_accounts WHERE id = ${accountId} AND user_id = ${userId} RETURNING id`);
    return (rows as unknown as unknown[]).length > 0;
  }

  private cred(ciphertext: string, iv: string, authTag: string): EncryptedCredential { return { ciphertext, iv, authTag }; }
}
