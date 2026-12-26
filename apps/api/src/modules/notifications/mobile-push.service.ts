import { createHash } from 'node:crypto';
import { errorMessage } from '../../common/exceptions/error-message';
import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CompanyRole } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { isAtLeast } from '../workforce/workforce-role.util';
import {
  ApnsSender, FcmSender, apnsCredentialsFromEnv, isRetryable, parseFcmCredentials,
  type MobilePushMessage, type SendResult,
} from './mobile-push.senders';
import type { PushNotificationInput } from './web-push.service';
import { previewBody, PUSH_TITLE, type PushPreview } from './push-preview';

// Native phone push (Android FCM, iOS APNs). M4OS stays the source of truth: the notification row is written
// first by NotificationsService, this only mirrors it to the person's registered phones, best-effort, and a
// failure here never affects the notification itself.
//
// Inert per platform until its credentials are set on the backend (Render):
//   FCM_SERVICE_ACCOUNT_JSON   Firebase service-account JSON (raw or base64)
//   APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_PRODUCTION
// None of these is ever sent to the app.

export type MobilePushPreview = PushPreview;

export interface MobilePushDeviceRow {
  id: string; userId: string; installationId: string; platform: 'android' | 'ios';
  deviceName: string | null; appVersion: string | null; enabled: boolean;
  revokedAt: Date | null; revokedByAdmin: boolean;
  lastSeenAt: Date | null; lastSuccessAt: Date | null; lastError: string | null; createdAt: Date;
}

export interface MobilePushPayload { title: string; body: string; data: Record<string, string>; priority: 'normal' | 'high' | 'critical' }

// What one delivery pass achieved. `retryable` > 0 means some device hit a transient or rate-limit failure and a
// later attempt (the Bull job's retry) may still deliver; devices already served are skipped on that retry.
export interface DeliverySummary { sent: number; skipped: number; invalid: number; retryable: number; failed: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fingerprint = (token: string) => createHash('sha256').update(token).digest('hex');

// What the phone receives. Only opaque references travel in `data`. The visible text follows the person's
// lock-screen preview choice; the default reveals nothing.
export function buildMobilePushPayload(n: PushNotificationInput, preview: PushPreview): MobilePushPayload {
  const priority = (n.priority === 'critical' || n.priority === 'high') ? n.priority : 'normal';
  const data: Record<string, string> = { notificationId: n.id, priority };
  if (n.resourceType) data.resourceType = n.resourceType;
  if (n.resourceId) data.resourceId = n.resourceId;
  if (n.projectId) data.projectId = n.projectId;
  return { title: PUSH_TITLE, body: previewBody(n, preview), data, priority };
}

@Injectable()
export class MobilePushService {
  private readonly logger = new Logger(MobilePushService.name);
  // Not readonly: withSenders() swaps them in tests.
  private fcm: Pick<FcmSender, 'send'> | null;
  private apns: Pick<ApnsSender, 'send'> | null;
  // Overridable in tests.
  retryDelayMs = 500;

  constructor(config: ConfigService, private readonly db: DatabaseService) {
    const fcmCreds = parseFcmCredentials(config.get<string>('FCM_SERVICE_ACCOUNT_JSON'));
    this.fcm = fcmCreds ? new FcmSender(fcmCreds) : null;
    const apnsCreds = apnsCredentialsFromEnv((k) => config.get<string>(k));
    this.apns = apnsCreds ? new ApnsSender(apnsCreds) : null;
  }

  /** Test seam. */
  withSenders(fcm: Pick<FcmSender, 'send'> | null, apns: Pick<ApnsSender, 'send'> | null): this {
    this.fcm = fcm;
    this.apns = apns;
    return this;
  }

  isConfigured(): boolean { return this.fcm !== null || this.apns !== null; }
  isPlatformConfigured(p: 'android' | 'ios'): boolean { return p === 'android' ? this.fcm !== null : this.apns !== null; }

  // The app asks this to decide whether to offer the switch at all.
  config() { return { android: this.fcm !== null, ios: this.apns !== null }; }

  /**
   * Registers (or refreshes the token of) this install for the signed-in person.
   *
   * Lifecycle rules:
   *  1. A token belongs to whoever is signed in on the phone now: the same token under any other account is removed,
   *     so the previous account stops receiving notifications on switching.
   *  2. A phone revoked by a company admin can never register again (under any installation id or account of the
   *     company) until an admin allows it again: the block follows the token, not the install id.
   *  3. A phone the person removed themselves is refused on AUTOMATIC registration (app start, token refresh) but
   *     accepted when the person explicitly turns notifications back on (`explicit: true`).
   */
  async register(
    companyId: string, userId: string,
    input: { installationId: string; platform: 'android' | 'ios'; token: string; deviceName?: string; appVersion?: string; explicit?: boolean },
  ): Promise<MobilePushDeviceRow> {
    try {
      return await this.registerInTenant(companyId, userId, input);
    } catch (e) {
      // A token is unique across the whole table, but row-level security hides other companies' rows from this
      // transaction. A phone signed into another company's account that did not unregister leaves such a row:
      // the same physical phone is now being enrolled here, so the stale row is removed (system access, token only).
      if ((e as { code?: string }).code !== '23505') throw e;
      await this.db.withSystemBypass(sql => sql`
        DELETE FROM mobile_push_devices WHERE token = ${input.token} AND revoked_at IS NULL AND company_id <> ${companyId}`);
      return this.registerInTenant(companyId, userId, input);
    }
  }

  private registerInTenant(
    companyId: string, userId: string,
    input: { installationId: string; platform: 'android' | 'ios'; token: string; deviceName?: string; appVersion?: string; explicit?: boolean },
  ): Promise<MobilePushDeviceRow> {
    const fp = fingerprint(input.token);
    return this.db.withTenant(companyId, async (sql) => {
      const [adminBlock] = await sql<{ id: string }[]>`
        SELECT id FROM mobile_push_devices WHERE token_fingerprint = ${fp} AND revoked_at IS NOT NULL AND revoked_by_admin = true LIMIT 1`;
      if (adminBlock) {
        throw new ForbiddenException({ code: 'DEVICE_REVOKED_BY_ADMIN', message: 'An administrator removed this phone. Ask an administrator to allow it again.' });
      }
      const [existing] = await sql<{ id: string; revokedAt: Date | null; revokedByAdmin: boolean }[]>`
        SELECT id, revoked_at, revoked_by_admin FROM mobile_push_devices WHERE user_id = ${userId} AND installation_id = ${input.installationId}`;
      if (existing?.revokedAt) {
        if (existing.revokedByAdmin) {
          throw new ForbiddenException({ code: 'DEVICE_REVOKED_BY_ADMIN', message: 'An administrator removed this phone. Ask an administrator to allow it again.' });
        }
        if (!input.explicit) {
          throw new ForbiddenException({ code: 'DEVICE_REMOVED', message: 'This phone was removed from your account. Turn notifications on again to use it.' });
        }
        // The person explicitly re-enrols a phone they removed: the old revoked row is replaced by a fresh one.
        await sql`DELETE FROM mobile_push_devices WHERE id = ${existing.id}`;
      }
      await sql`DELETE FROM mobile_push_devices WHERE token = ${input.token} AND revoked_at IS NULL AND NOT (user_id = ${userId} AND installation_id = ${input.installationId})`;
      const [row] = await sql<MobilePushDeviceRow[]>`
        INSERT INTO mobile_push_devices (company_id, user_id, installation_id, platform, token, token_fingerprint, device_name, app_version, last_seen_at)
        VALUES (${companyId}, ${userId}, ${input.installationId}, ${input.platform}, ${input.token}, ${fp}, ${input.deviceName?.slice(0, 255) ?? null}, ${input.appVersion?.slice(0, 50) ?? null}, NOW())
        ON CONFLICT (user_id, installation_id) DO UPDATE
          SET token = EXCLUDED.token, token_fingerprint = EXCLUDED.token_fingerprint, platform = EXCLUDED.platform,
              device_name = COALESCE(EXCLUDED.device_name, mobile_push_devices.device_name),
              app_version = EXCLUDED.app_version, last_seen_at = NOW(), last_error = NULL
        RETURNING id, user_id, installation_id, platform, device_name, app_version, enabled, revoked_at, revoked_by_admin, last_seen_at, last_success_at, last_error, created_at`;
      return row;
    });
  }

  /** Switching push off on a phone, or signing out: the row is deleted (no revoked state is created). */
  async unregister(companyId: string, userId: string, installationId: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      DELETE FROM mobile_push_devices WHERE user_id = ${userId} AND installation_id = ${installationId} AND revoked_at IS NULL`);
  }

  // Own phones; every company phone (including admin-revoked ones, so they can be allowed again) for company_admin and above.
  async list(companyId: string, userId: string, role: CompanyRole): Promise<MobilePushDeviceRow[]> {
    const all = isAtLeast(role, 'company_admin');
    return this.db.withTenant(companyId, sql => sql<MobilePushDeviceRow[]>`
      SELECT id, user_id, installation_id, platform, device_name, app_version, enabled, revoked_at, revoked_by_admin, last_seen_at, last_success_at, last_error, created_at
      FROM mobile_push_devices
      WHERE ${all ? sql`(revoked_at IS NULL OR revoked_by_admin = true)` : sql`revoked_at IS NULL AND user_id = ${userId}`}
      ORDER BY last_seen_at DESC`);
  }

  private async assertAccess(companyId: string, userId: string, role: CompanyRole, id: string) {
    const [d] = await this.db.withTenant(companyId, sql => sql<{ id: string; userId: string }[]>`
      SELECT id, user_id FROM mobile_push_devices WHERE id = ${id}`);
    if (!d) throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Device not found.' });
    if (d.userId !== userId && !isAtLeast(role, 'company_admin')) {
      throw new ForbiddenException({ code: 'NOT_DEVICE_OWNER', message: 'You do not own this device.' });
    }
    return d;
  }

  async setEnabled(companyId: string, userId: string, role: CompanyRole, id: string, enabled: boolean) {
    await this.assertAccess(companyId, userId, role, id);
    await this.db.withTenant(companyId, sql => sql`UPDATE mobile_push_devices SET enabled = ${enabled} WHERE id = ${id} AND revoked_at IS NULL`);
  }

  /**
   * Removes a phone from the account and stops pushes at once; the row stays (revoked, token blanked, fingerprint kept)
   * so the phone cannot re-register on its own. Revoked by an administrator on someone else's phone: only an admin can
   * allow it again. Removed by its own owner: the owner can re-enrol it explicitly.
   */
  async revoke(companyId: string, userId: string, role: CompanyRole, id: string) {
    const d = await this.assertAccess(companyId, userId, role, id);
    const byAdmin = d.userId !== userId;
    await this.db.withTenant(companyId, sql => sql`
      UPDATE mobile_push_devices
      SET revoked_at = NOW(), revoked_by = ${userId}, revoked_by_admin = ${byAdmin}, enabled = false, token = 'revoked:' || id::text
      WHERE id = ${id}`);
  }

  /** Company admin lifts an administrator revocation: the revoked row is deleted so the phone can enrol again. */
  async allowAgain(companyId: string, role: CompanyRole, id: string) {
    if (!isAtLeast(role, 'company_admin')) throw new ForbiddenException({ code: 'ADMIN_ONLY', message: 'Only an administrator can allow a removed phone again.' });
    const res = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM mobile_push_devices WHERE id = ${id} AND revoked_at IS NOT NULL RETURNING id`);
    if (res.length === 0) throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Removed phone not found.' });
  }

  /** Convenience used by tests and the inline fallback: one pass, returns how many devices accepted it. */
  async sendToUser(companyId: string, userId: string, notification: PushNotificationInput, preview: PushPreview = 'generic', attempts = 3): Promise<number> {
    return (await this.deliver(companyId, userId, notification, preview, attempts)).sent;
  }

  /**
   * Hands one notification to every enabled phone of an active person. Never throws.
   * Each device is independent: one failing, slow or invalid device never blocks the others.
   * Duplicate prevention: a device is claimed for a notification id (last_notification_id) before sending, so a
   * retried job or a repeated call never sends the same notification to the same phone twice; the claim is released
   * if the send fails so a retry can still deliver it.
   */
  async deliver(companyId: string, userId: string, notification: PushNotificationInput, preview: PushPreview = 'generic', attempts = 1): Promise<DeliverySummary> {
    const summary: DeliverySummary = { sent: 0, skipped: 0, invalid: 0, retryable: 0, failed: 0 };
    if (!this.isConfigured()) return summary;
    try {
      const devices = await this.db.withTenant(companyId, sql => sql<{ id: string; platform: 'android' | 'ios'; token: string }[]>`
        SELECT d.id, d.platform, d.token
        FROM mobile_push_devices d JOIN users u ON u.id = d.user_id
        WHERE d.user_id = ${userId} AND d.enabled = true AND d.revoked_at IS NULL AND u.is_active = true`);
      if (devices.length === 0) return summary;
      const p = buildMobilePushPayload(notification, preview);
      const msg: MobilePushMessage = { dedupeTag: notification.id, title: p.title, body: p.body, priority: p.priority, data: p.data };
      await Promise.all(devices.map(async (d) => {
        try {
          const sender = d.platform === 'android' ? this.fcm : this.apns;
          if (!sender) return;
          const claimed = await this.db.withTenant(companyId, sql => sql`
            UPDATE mobile_push_devices SET last_notification_id = ${notification.id}
            WHERE id = ${d.id} AND last_notification_id IS DISTINCT FROM ${notification.id} RETURNING id`);
          if (claimed.length === 0) { summary.skipped += 1; return; }
          const result = await this.sendWithRetry(sender, d.token, msg, attempts);
          if (result.ok) {
            summary.sent += 1;
            await this.db.withTenant(companyId, sql => sql`UPDATE mobile_push_devices SET last_success_at = NOW(), last_error = NULL WHERE id = ${d.id}`);
            return;
          }
          if (result.kind === 'invalid') {
            summary.invalid += 1;
            await this.db.withTenant(companyId, sql => sql`DELETE FROM mobile_push_devices WHERE id = ${d.id}`);
            this.logger.log(`Removed invalid ${d.platform} push token for user ${userId} (${result.detail})`);
            return;
          }
          // Not delivered: release the claim so a retry (or the next attempt of this notification) can try again.
          if (isRetryable(result)) summary.retryable += 1; else summary.failed += 1;
          await this.db.withTenant(companyId, sql => sql`
            UPDATE mobile_push_devices SET last_error = ${result.detail.slice(0, 255)},
              last_notification_id = CASE WHEN last_notification_id = ${notification.id} THEN NULL ELSE last_notification_id END
            WHERE id = ${d.id}`);
          if (result.kind === 'auth') this.logger.error(`Push provider rejected our ${d.platform} credentials (${result.detail}). Check the Render configuration.`);
          else this.logger.warn(`Mobile push to one ${d.platform} device failed (${result.kind}): ${result.detail}`);
        } catch (err) {
          summary.failed += 1;
          this.logger.warn(`Mobile push to one device failed: ${errorMessage(err)}`);
        }
      }));
      return summary;
    } catch (err) {
      this.logger.warn(`Mobile push for user ${userId} failed: ${errorMessage(err)}`);
      return summary;
    }
  }

  // Retries only transient and rate-limit failures, with a small backoff. Invalid tokens, rejected credentials and
  // other errors are never retried. In the queued path `attempts` is 1: Bull owns the retries (durable, backed off).
  private async sendWithRetry(sender: Pick<FcmSender, 'send'>, token: string, msg: MobilePushMessage, attempts: number): Promise<SendResult> {
    let result: SendResult = { ok: false, kind: 'other', detail: 'not attempted' };
    for (let attempt = 1; attempt <= attempts; attempt++) {
      result = await sender.send(token, msg);
      if (result.ok || !isRetryable(result) || attempt === attempts) return result;
      await sleep(this.retryDelayMs * 2 ** (attempt - 1));
    }
    return result;
  }
}
