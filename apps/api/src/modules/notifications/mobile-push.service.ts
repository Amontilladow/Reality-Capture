import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CompanyRole } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { isAtLeast } from '../workforce/workforce-role.util';
import {
  ApnsSender, FcmSender, apnsCredentialsFromEnv, parseFcmCredentials,
  type MobilePushMessage, type SendResult,
} from './mobile-push.senders';
import type { PushNotificationInput } from './web-push.service';

// Native phone push (Android FCM, iOS APNs). M4OS stays the source of truth:
// the notification row is written first by NotificationsService, this only
// mirrors it to the person's registered phones, best-effort, and never throws.
//
// Inert per platform until its credentials are set on the backend (Render):
//   FCM_SERVICE_ACCOUNT_JSON   Firebase service-account JSON (raw or base64)
//   APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_PRODUCTION
// None of these is ever sent to the app.

export type MobilePushPreview = 'generic' | 'title' | 'full';

export interface MobilePushDeviceRow {
  id: string; userId: string; companyId?: string; installationId: string; platform: 'android' | 'ios'; token: string;
  deviceName: string | null; appVersion: string | null; enabled: boolean; revokedAt: Date | null;
  lastSeenAt: Date | null; lastSuccessAt: Date | null; lastError: string | null; createdAt: Date;
}

export interface MobilePushPayload { title: string; body: string; data: Record<string, string>; priority: 'normal' | 'high' | 'critical' }

const MAX_ATTEMPTS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// What the phone receives. Only opaque references travel: no storage URL, no
// private content. `preview` is the person's lock-screen privacy choice.
export function buildMobilePushPayload(n: PushNotificationInput, preview: MobilePushPreview): MobilePushPayload {
  const priority = (n.priority === 'critical' || n.priority === 'high') ? n.priority : 'normal';
  const title = 'M4OS';
  const body = preview === 'generic'
    ? 'You have a new notification.'
    : preview === 'title' ? n.title : (n.body ? `${n.title}\n${n.body}` : n.title);
  const data: Record<string, string> = { notificationId: n.id, priority };
  if (n.resourceType) data.resourceType = n.resourceType;
  if (n.resourceId) data.resourceId = n.resourceId;
  if (n.projectId) data.projectId = n.projectId;
  return { title, body, data, priority };
}

@Injectable()
export class MobilePushService {
  private readonly logger = new Logger(MobilePushService.name);
  private readonly fcm: FcmSender | null;
  private readonly apns: ApnsSender | null;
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
    (this as unknown as { fcm: unknown }).fcm = fcm; (this as unknown as { apns: unknown }).apns = apns;
    return this;
  }

  isConfigured(): boolean { return this.fcm !== null || this.apns !== null; }
  isPlatformConfigured(p: 'android' | 'ios'): boolean { return p === 'android' ? this.fcm !== null : this.apns !== null; }

  // The app asks this to decide whether to offer the switch at all.
  config() { return { android: this.fcm !== null, ios: this.apns !== null }; }

  /**
   * Called on login, app start and token refresh. A phone belongs to the person
   * currently signed in on it: the same token under any other account is removed,
   * and a refreshed token replaces this install's previous row. A revoked install
   * cannot register itself again.
   */
  async register(companyId: string, userId: string, input: { installationId: string; platform: 'android' | 'ios'; token: string; deviceName?: string; appVersion?: string }): Promise<MobilePushDeviceRow> {
    return this.db.withTenant(companyId, async (sql) => {
      const [existing] = await sql<{ revokedAt: Date | null }[]>`
        SELECT revoked_at FROM mobile_push_devices WHERE user_id = ${userId} AND installation_id = ${input.installationId}`;
      if (existing?.revokedAt) {
        throw new ForbiddenException({ code: 'DEVICE_REVOKED', message: 'This device was removed from your account. Sign in again after an administrator allows it, or remove it from Profile.' });
      }
      await sql`DELETE FROM mobile_push_devices WHERE token = ${input.token} AND revoked_at IS NULL AND NOT (user_id = ${userId} AND installation_id = ${input.installationId})`;
      const [row] = await sql<MobilePushDeviceRow[]>`
        INSERT INTO mobile_push_devices (company_id, user_id, installation_id, platform, token, device_name, app_version, last_seen_at)
        VALUES (${companyId}, ${userId}, ${input.installationId}, ${input.platform}, ${input.token}, ${input.deviceName?.slice(0, 255) ?? null}, ${input.appVersion?.slice(0, 50) ?? null}, NOW())
        ON CONFLICT (user_id, installation_id) DO UPDATE
          SET token = EXCLUDED.token, platform = EXCLUDED.platform, device_name = COALESCE(EXCLUDED.device_name, mobile_push_devices.device_name),
              app_version = EXCLUDED.app_version, last_seen_at = NOW(), last_error = NULL
        RETURNING id, user_id, installation_id, platform, device_name, app_version, enabled, revoked_at, last_seen_at, last_success_at, last_error, created_at`;
      return row;
    });
  }

  /** Logout or switching account: this install stops receiving this person's notifications. */
  async unregister(companyId: string, userId: string, installationId: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      DELETE FROM mobile_push_devices WHERE user_id = ${userId} AND installation_id = ${installationId} AND revoked_at IS NULL`);
  }

  // Own devices; every company device for company_admin and above (same rule as workforce devices).
  async list(companyId: string, userId: string, role: CompanyRole): Promise<Omit<MobilePushDeviceRow, 'token'>[]> {
    const all = isAtLeast(role, 'company_admin');
    return this.db.withTenant(companyId, sql => sql`
      SELECT id, user_id, installation_id, platform, device_name, app_version, enabled, revoked_at, last_seen_at, last_success_at, last_error, created_at
      FROM mobile_push_devices
      WHERE revoked_at IS NULL ${all ? sql`` : sql`AND user_id = ${userId}`}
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

  /** Takes effect on the very next send; the row stays (revoked) so the install cannot re-register. */
  async revoke(companyId: string, userId: string, role: CompanyRole, id: string) {
    await this.assertAccess(companyId, userId, role, id);
    await this.db.withTenant(companyId, sql => sql`
      UPDATE mobile_push_devices SET revoked_at = NOW(), revoked_by = ${userId}, enabled = false, token = 'revoked:' || id::text WHERE id = ${id}`);
  }

  /**
   * Sends to every enabled, active-account device the person has. Never throws.
   * Returns the number of devices the provider accepted.
   */
  async sendToUser(companyId: string, userId: string, notification: PushNotificationInput, preview: MobilePushPreview = 'generic'): Promise<number> {
    if (!this.isConfigured()) return 0;
    try {
      const devices = await this.db.withTenant(companyId, sql => sql<Pick<MobilePushDeviceRow, 'id' | 'platform' | 'token'>[]>`
        SELECT d.id, d.platform, d.token
        FROM mobile_push_devices d JOIN users u ON u.id = d.user_id
        WHERE d.user_id = ${userId} AND d.enabled = true AND d.revoked_at IS NULL AND u.is_active = true`);
      if (devices.length === 0) return 0;
      const p = buildMobilePushPayload(notification, preview);
      const msg: MobilePushMessage = { collapseKey: notification.id, title: p.title, body: p.body, priority: p.priority, data: p.data };
      let sent = 0;
      await Promise.all(devices.map(async (d) => {
        const sender = d.platform === 'android' ? this.fcm : this.apns;
        if (!sender) return;
        const result = await this.sendWithRetry(sender, d.token, msg);
        if (result.ok) {
          sent += 1;
          await this.db.withTenant(companyId, sql => sql`UPDATE mobile_push_devices SET last_success_at = NOW(), last_error = NULL WHERE id = ${d.id}`);
        } else if (result.kind === 'invalid') {
          await this.db.withTenant(companyId, sql => sql`DELETE FROM mobile_push_devices WHERE id = ${d.id}`);
          this.logger.log(`Removed invalid ${d.platform} push token for user ${userId} (${result.detail})`);
        } else {
          await this.db.withTenant(companyId, sql => sql`UPDATE mobile_push_devices SET last_error = ${result.detail.slice(0, 255)} WHERE id = ${d.id}`);
          this.logger.warn(`Mobile push to one ${d.platform} device failed (${result.kind}): ${result.detail}`);
        }
      }));
      return sent;
    } catch (err) {
      this.logger.warn(`Mobile push for user ${userId} failed: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }

  // Retries only transient failures (network, 429, 5xx), with a small backoff.
  // The collapse key makes a repeat of the same notification replace rather than stack.
  private async sendWithRetry(sender: Pick<FcmSender, 'send'>, token: string, msg: MobilePushMessage): Promise<SendResult> {
    let result: SendResult = { ok: false, kind: 'other', detail: 'not attempted' };
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      result = await sender.send(token, msg);
      if (result.ok || result.kind !== 'transient' || attempt === MAX_ATTEMPTS) return result;
      await sleep(this.retryDelayMs * 2 ** (attempt - 1));
    }
    return result;
  }
}
