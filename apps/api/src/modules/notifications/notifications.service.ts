import { Injectable, NotFoundException, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { DatabaseService } from '../../database/database.service';
import { NotificationsGateway } from './notifications.gateway';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { WebPushService, type PushNotificationInput } from './web-push.service';
import { MobilePushService, type MobilePushPreview } from './mobile-push.service';
import { NOTIFICATION_MOBILE_PUSH_JOB_NAME, type NotificationMobilePushJobData } from './notification-mobile-push.constants';
import { NOTIFICATION_EMAIL_QUEUE, NOTIFICATION_EMAIL_JOB_NAME, type NotificationEmailJobData } from './notification-email.constants';
import { NOTIFICATION_WHATSAPP_QUEUE, NOTIFICATION_WHATSAPP_JOB_NAME, type NotificationWhatsAppJobData } from './notification-whatsapp.constants';
import type { PaginationQuery } from '@engineeringos/types';

// Meta's WhatsApp Cloud API wants plain digits with country code, no
// leading '+', spaces, or punctuation. users.phone is free-text (whatever
// format was typed into the profile form), so this is a best-effort
// normalization, not real E.164 validation; too short after stripping
// almost certainly means "not actually a usable number" rather than a
// real international number, so it's treated the same as no number on file.
function toWhatsAppPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8 ? digits : null;
}

export const NOTIFICATION_PRIORITIES = ['normal', 'high', 'critical'] as const;
export type NotificationPriority = typeof NOTIFICATION_PRIORITIES[number];

// A coarse grouping over the many fine-grained `type` values every caller
// already sets (e.g. 'issue_assigned', 'rfi_overdue'): what the notification
// center's category filter and (future) per-category channel preferences
// operate on. Not exhaustive of every possible future module -- a caller
// that passes an uncategorized type is still stored and delivered, just
// absent from category filtering, so this never blocks a new event type
// from shipping while its category gets sorted out.
export const NOTIFICATION_CATEGORIES = [
  'drawing', 'issue', 'ncr', 'sor', 'rfi', 'submittal', 'assignment', 'approval', 'deadline', 'announcement',
  // Phase 4: NotificationEscalationService's own category, for the
  // unacknowledged-critical-item notification it creates for a manager --
  // never set by any other caller.
  'escalation',
] as const;
export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number];

// Phase 4 of the notification engine: per-user channel preferences,
// stored in the existing users.preferences JSONB column under a
// 'notifications' sub-key -- same reuse-not-new-column pattern as
// UsersService.update()'s onboardingCompleted. Defaults are deliberately
// asymmetric: email defaults ON (matches Phase 2's original fixed rule,
// so nobody's email notifications silently stop the day this ships) while
// WhatsApp defaults OFF (explicit opt-in required even once Meta
// credentials exist, since it's the one channel with a real per-message
// cost -- master spec section 10's zero-unapproved-cost requirement,
// applied per-user this time rather than per-deployment).
export interface NotificationPreferences {
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  mutedCategories: NotificationCategory[];
  // What a phone's lock screen may show. Default 'generic' reveals nothing; the person may choose more.
  mobilePushPreview: MobilePushPreview;
}

const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  emailEnabled: true,
  whatsappEnabled: false,
  mutedCategories: [],
  mobilePushPreview: 'generic',
};

function parsePreferences(raw: unknown): NotificationPreferences {
  const stored = (raw as { notifications?: Partial<NotificationPreferences> } | null)?.notifications ?? {};
  return {
    emailEnabled: stored.emailEnabled ?? DEFAULT_NOTIFICATION_PREFERENCES.emailEnabled,
    whatsappEnabled: stored.whatsappEnabled ?? DEFAULT_NOTIFICATION_PREFERENCES.whatsappEnabled,
    mutedCategories: stored.mutedCategories ?? DEFAULT_NOTIFICATION_PREFERENCES.mutedCategories,
    mobilePushPreview: (['generic', 'title', 'full'] as const).includes(stored.mobilePushPreview as MobilePushPreview)
      ? stored.mobilePushPreview as MobilePushPreview : DEFAULT_NOTIFICATION_PREFERENCES.mobilePushPreview,
  };
}

// Shared by every module whose own record carries a critical/high/medium/low
// (issues, qaqc_records) or critical/high/normal/low severity: 'critical'
// and 'high' both carry real urgency a notification's own priority should
// reflect (master spec section 6); 'medium'/'low'/anything else collapses
// to 'normal' rather than inventing a 4th notification-priority tier.
export function toNotificationPriority(recordPriority: string | null | undefined): NotificationPriority {
  if (recordPriority === 'critical') return 'critical';
  if (recordPriority === 'high') return 'high';
  return 'normal';
}

export interface CreateNotificationInput {
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  projectId?: string | null;
  createdBy?: string | null;
  category?: NotificationCategory | null;
  priority?: NotificationPriority;
  actionRequired?: boolean;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly gateway: NotificationsGateway,
    private readonly whatsapp: WhatsAppService,
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE) private readonly emailQueue: Queue<NotificationEmailJobData | NotificationMobilePushJobData>,
    @InjectQueue(NOTIFICATION_WHATSAPP_QUEUE) private readonly whatsappQueue: Queue<NotificationWhatsAppJobData>,
    // Optional so the many specs that build this service by hand keep
    // working unchanged; always provided by NotificationsModule.
    @Optional() private readonly webPush?: WebPushService,
    @Optional() private readonly mobilePush?: MobilePushService,
  ) {}

  // Called synchronously from other services (e.g. IssuesService on
  // assignment). Deliberately not fire-and-forget like AiClientService;
  // an in-app notification IS the feature here, not a best-effort side
  // effect, so a failure to write it should surface rather than vanish
  // silently. Callers that want to isolate failures can still wrap this.
  async create(companyId: string, input: CreateNotificationInput) {
    const priority = input.priority ?? 'normal';
    const [row] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO notifications
        (company_id, user_id, type, title, body, resource_type, resource_id, project_id, created_by,
         category, priority, action_required)
      VALUES
        (${companyId}, ${input.userId}, ${input.type}, ${input.title},
         ${input.body ?? null}, ${input.resourceType ?? null},
         ${input.resourceId ?? null}, ${input.projectId ?? null}, ${input.createdBy ?? null},
         ${input.category ?? null}, ${priority}, ${input.actionRequired ?? false})
      RETURNING id, user_id, type, title, body, resource_type, resource_id, project_id, read_at, created_at,
                category, priority, action_required, acknowledged_at
    `);
    // Real-time push (master spec section 4): best-effort, never allowed to
    // fail the write itself -- a client with no open socket just falls back
    // to the existing poll, same as before this existed.
    try {
      this.gateway.emitToUser(input.userId, row);
    } catch (err) {
      this.logger.warn(`Failed to push real-time notification to user ${input.userId}: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Phases 2/3 (email + WhatsApp channels): best-effort, never allowed to
    // fail or slow down the write above -- identical contract to the
    // gateway push. Phase 4 replaces Phases 2/3's original fixed
    // high/critical/actionRequired rules with the user's own preferences,
    // with one deliberate override: 'critical' priority always reaches
    // email regardless of emailEnabled/mutedCategories (an incident a
    // human marked critical should not be silently muted), the same
    // escalation-overrides-preference principle NotificationEscalationService
    // applies on its own timer for unacknowledged items. WhatsApp never
    // gets that override -- see whatsappEnabled's own comment above.
    try {
      await this.dispatchChannels(companyId, row.id as string, input.userId, priority, input.actionRequired ?? false, input.category ?? null);
    } catch (err) {
      this.logger.warn(`Failed to dispatch channel notifications for user ${input.userId}: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Phone/browser push (Web Push): fire-and-forget so a slow push service
    // never delays the caller; WebPushService never throws.
    void this.pushToDevices(companyId, row, input, priority);

    return row;
  }

  // Same preference rule as email: a muted category isn't pushed, except
  // 'critical', which always reaches the person.
  private async pushToDevices(
    companyId: string, row: Record<string, unknown>, input: CreateNotificationInput, priority: NotificationPriority,
  ): Promise<void> {
    const webOn = this.webPush?.isConfigured() ?? false;
    const mobileOn = this.mobilePush?.isConfigured() ?? false;
    if (!webOn && !mobileOn) return;
    try {
      // One preferences read serves both channels: muted categories skip both,
      // 'critical' always goes through, and the lock-screen preview setting
      // only applies to phones.
      const prefs = await this.getPreferences(companyId, input.userId);
      if (priority !== 'critical' && input.category && prefs.mutedCategories.includes(input.category)) return;
      const payload = {
        id: String(row.id),
        title: input.title,
        body: input.body ?? null,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        projectId: input.projectId ?? null,
        priority,
      };
      // Web Push and native phone push coexist; neither throws, and a failure in one never blocks the other.
      // Both honour the same lock-screen preview (default: nothing about the notification is shown).
      await Promise.all([
        webOn ? this.webPush!.sendToUser(companyId, input.userId, payload, prefs.mobilePushPreview) : Promise.resolve(0),
        mobileOn ? this.enqueueMobilePush(companyId, input.userId, payload, prefs.mobilePushPreview) : Promise.resolve(),
      ]);
    } catch (err) {
      this.logger.warn(`Push notification for user ${input.userId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Native phone push runs as a named job on the existing delivery queue, so a provider outage is retried durably
  // with backoff instead of being lost. If the queue itself is unavailable, one inline attempt is made instead.
  private async enqueueMobilePush(companyId: string, userId: string, payload: PushNotificationInput, preview: MobilePushPreview): Promise<void> {
    try {
      const data: NotificationMobilePushJobData = { companyId, userId, notificationId: payload.id };
      await this.emailQueue.add(NOTIFICATION_MOBILE_PUSH_JOB_NAME, data);
    } catch (err) {
      this.logger.warn(`Mobile push queue unavailable for user ${userId} (${err instanceof Error ? err.message : String(err)}); sending inline.`);
      await this.mobilePush!.deliver(companyId, userId, payload, preview, 2);
    }
  }

  // Whether WhatsApp can send at all on this server (Meta Business
  // credentials configured). The screen offers the WhatsApp opt-in only
  // then (user test 19 Dec 2026: opt-in offered while the delivery log said
  // the channel was inactive).
  isWhatsAppAvailable(): boolean {
    try { return this.whatsapp.isConfigured(); } catch { return false; }
  }

  async getPreferences(companyId: string, userId: string): Promise<NotificationPreferences> {
    const [user] = await this.db.withTenant(companyId, sql => sql`
      SELECT preferences FROM users WHERE id = ${userId} AND company_id = ${companyId}
    `);
    return parsePreferences(user?.preferences);
  }

  async updatePreferences(companyId: string, userId: string, patch: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
    const current = await this.getPreferences(companyId, userId);
    const merged: NotificationPreferences = {
      emailEnabled: patch.emailEnabled ?? current.emailEnabled,
      whatsappEnabled: patch.whatsappEnabled ?? current.whatsappEnabled,
      mutedCategories: patch.mutedCategories ?? current.mutedCategories,
      mobilePushPreview: patch.mobilePushPreview ?? current.mobilePushPreview,
    };
    await this.db.withTenant(companyId, (sql) => {
      // sql.json(), not JSON.stringify() -- see webhooks.service.ts's
      // emitEvent() for the exact double-encoding failure mode this avoids.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = sql.json(merged as any);
      return sql`
        UPDATE users SET preferences = jsonb_set(COALESCE(preferences, '{}'::jsonb), '{notifications}', ${json})
        WHERE id = ${userId} AND company_id = ${companyId}
      `;
    });
    return merged;
  }

  private async dispatchChannels(
    companyId: string, notificationId: string, userId: string,
    priority: NotificationPriority, actionRequired: boolean, category: NotificationCategory | null,
    options: { skipWhatsApp?: boolean } = {},
  ): Promise<void> {
    const [recipient] = await this.db.withTenant(companyId, sql => sql`
      SELECT email, phone, preferences FROM users WHERE id = ${userId} AND is_active = true
    `);
    if (!recipient) return;
    const prefs = parsePreferences(recipient.preferences);
    const categoryMuted = category !== null && prefs.mutedCategories.includes(category);

    const shouldEmail = (priority !== 'normal' || actionRequired)
      && (priority === 'critical' || (prefs.emailEnabled && !categoryMuted));
    if (shouldEmail && recipient.email) {
      try {
        const [delivery] = await this.db.withTenant(companyId, sql => sql`
          INSERT INTO notification_email_deliveries (company_id, notification_id, to_email)
          VALUES (${companyId}, ${notificationId}, ${recipient.email})
          RETURNING id
        `);
        await this.emailQueue.add(NOTIFICATION_EMAIL_JOB_NAME, { companyId, deliveryId: delivery.id as string });
      } catch (err) {
        this.logger.warn(`Failed to enqueue notification email for user ${userId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // isConfigured() must be checked before this ever creates a delivery
    // row or queues a job, not just before the processor would actually
    // call Meta's API, so a WhatsApp channel without real credentials (or
    // a user who hasn't opted in) costs nothing and leaves no delivery-log
    // noise -- master spec section 10's zero-unapproved-cost requirement.
    // Drawing-change events never take this legacy critical-only path: their WhatsApp delivery is decided by
    // DrawingChangeNotificationService against explicit consent records.
    const shouldWhatsApp = !options.skipWhatsApp && priority === 'critical' && prefs.whatsappEnabled && this.whatsapp.isConfigured();
    const toPhone = shouldWhatsApp ? toWhatsAppPhone(recipient.phone as string | null) : null;
    if (toPhone) {
      try {
        const [delivery] = await this.db.withTenant(companyId, sql => sql`
          INSERT INTO notification_whatsapp_deliveries (company_id, notification_id, to_phone)
          VALUES (${companyId}, ${notificationId}, ${toPhone})
          RETURNING id
        `);
        await this.whatsappQueue.add(NOTIFICATION_WHATSAPP_JOB_NAME, { companyId, deliveryId: delivery.id as string });
      } catch (err) {
        this.logger.warn(`Failed to enqueue notification WhatsApp message for user ${userId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // ── Drawing-change events ────────────────────────────────────────────────
  // The in-app notification for one project member and one drawing event. The (user_id, event_id) unique
  // index makes a retried worker job a no-op: the existing row is returned with `created: false` and no
  // channel side effect runs a second time. Never routed through create()'s legacy WhatsApp rule.
  async createForDrawingEvent(
    companyId: string,
    input: CreateNotificationInput & { eventId: string; groupKey?: string | null; secondaryChannels?: boolean },
  ): Promise<{ id: string; created: boolean }> {
    const priority = input.priority ?? 'normal';
    const [row] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO notifications
        (company_id, user_id, type, title, body, resource_type, resource_id, project_id, created_by,
         category, priority, action_required, event_id, group_key)
      VALUES
        (${companyId}, ${input.userId}, ${input.type}, ${input.title}, ${input.body ?? null}, ${input.resourceType ?? null},
         ${input.resourceId ?? null}, ${input.projectId ?? null}, ${input.createdBy ?? null},
         ${input.category ?? 'drawing'}, ${priority}, ${input.actionRequired ?? false}, ${input.eventId}, ${input.groupKey ?? null})
      ON CONFLICT (user_id, event_id) WHERE event_id IS NOT NULL DO NOTHING
      RETURNING id, user_id, type, title, body, resource_type, resource_id, project_id, read_at, created_at,
                category, priority, action_required, acknowledged_at, group_key
    `);
    if (!row) {
      const [existing] = await this.db.withTenant(companyId, sql => sql`
        SELECT id FROM notifications WHERE user_id = ${input.userId} AND event_id = ${input.eventId}
      `);
      return { id: existing.id as string, created: false };
    }
    try { this.gateway.emitToUser(input.userId, row); } catch { /* socket-less client falls back to polling */ }
    if (input.secondaryChannels !== false) {
      try {
        await this.dispatchChannels(companyId, row.id as string, input.userId, priority, false, 'drawing', { skipWhatsApp: true });
      } catch (err) {
        this.logger.warn(`Failed to dispatch secondary channels for user ${input.userId}: ${err instanceof Error ? err.message : String(err)}`);
      }
      void this.pushToDevices(companyId, row, input, priority);
    }
    return { id: row.id as string, created: true };
  }

  // Grouping columns exist only once migration 115 is applied; until then the original queries run unchanged.
  private groupingKnown: { value: boolean; checkedAt: number } | null = null;
  private async groupingAvailable(companyId: string): Promise<boolean> {
    const now = Date.now();
    if (this.groupingKnown && (this.groupingKnown.value || now - this.groupingKnown.checkedAt < 60_000)) return this.groupingKnown.value;
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'notifications' AND column_name = 'group_key') AS present
    `);
    this.groupingKnown = { value: Boolean(row?.present), checkedAt: now };
    return this.groupingKnown.value;
  }

  async findAll(companyId: string, userId: string, query: PaginationQuery & { unreadOnly?: boolean; category?: string; search?: string }) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    // `@Query()` has no decorated DTO class here, so query.unreadOnly never
    // gets coerced from the query-string value "true"/"false" to a real
    // boolean before this point; and interpolating that string with an
    // explicit `::boolean` cast doesn't save it either: confirmed by direct
    // reproduction against postgres.js, a JS *string* parameter cast with
    // `::boolean` comes back `false` for every input, a real serialization
    // bug, not just a missing cast (see issues.service.ts findAll()'s
    // identical fix for the full writeup). Coercing to a real JS
    // boolean here, before it reaches the SQL template, is the fix.
    const unreadOnly = query.unreadOnly === true || (query.unreadOnly as unknown) === 'true';
    const category = query.category || null;
    const search = query.search?.trim() || null;

    const grouped = await this.groupingAvailable(companyId);
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT
        id, type, title, body, resource_type, resource_id, project_id, read_at, created_at,
        category, priority, action_required, acknowledged_at,
        ${grouped ? sql`group_key` : sql`NULL::text AS group_key`},
        COUNT(*) OVER() AS full_count
      FROM notifications
      WHERE user_id = ${userId}
        AND (NOT ${unreadOnly} OR read_at IS NULL)
        AND (${category}::text IS NULL OR category = ${category})
        AND (${search}::text IS NULL OR title ILIKE '%' || ${search} || '%' OR body ILIKE '%' || ${search} || '%')
      ORDER BY created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  async getUnreadCount(companyId: string, userId: string) {
    // A bulk operation's per-drawing notifications share a group_key and count as ONE unread item; the
    // individual rows stay in the history so every drawing's change remains inspectable.
    const grouped = await this.groupingAvailable(companyId);
    const [row] = await this.db.withTenant(companyId, sql => grouped ? sql`
      SELECT COUNT(DISTINCT COALESCE(group_key, id::text))::int AS count FROM notifications
      WHERE user_id = ${userId} AND read_at IS NULL
    ` : sql`
      SELECT COUNT(*)::int AS count FROM notifications
      WHERE user_id = ${userId} AND read_at IS NULL
    `);
    return { count: row?.count ?? 0 };
  }

  async markRead(companyId: string, userId: string, id: string) {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      UPDATE notifications
      SET read_at = NOW()
      WHERE id = ${id} AND user_id = ${userId} AND read_at IS NULL
      RETURNING id, read_at
    `);
    if (!row) {
      // Either it doesn't exist, isn't this user's, or is already read;
      // check existence to give an honest 404 vs a silent no-op.
      const [existing] = await this.db.withTenant(companyId, sql => sql`
        SELECT id, read_at FROM notifications WHERE id = ${id} AND user_id = ${userId}
      `);
      if (!existing) throw new NotFoundException(`Notification ${id} not found.`);
      return existing;
    }
    return row;
  }

  async markGroupRead(companyId: string, userId: string, groupKey: string) {
    const rows = await this.db.withTenant(companyId, sql => sql`
      UPDATE notifications SET read_at = NOW() WHERE user_id = ${userId} AND group_key = ${groupKey} AND read_at IS NULL RETURNING id
    `);
    return { updated: rows.length };
  }

  async markAllRead(companyId: string, userId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql`
      UPDATE notifications
      SET read_at = NOW()
      WHERE user_id = ${userId} AND read_at IS NULL
      RETURNING id
    `);
    return { updated: rows.length };
  }

  // Distinct from markRead (master spec section 6: "acknowledgment must be
  // distinct from merely reading a notification"), for the escalation rules
  // a later phase adds: opening the dropdown is not the same signal as a
  // human confirming they will act on an action-required item. Implicitly
  // marks it read too -- there's no real scenario where a notification is
  // acknowledged but still shown as unread.
  async acknowledge(companyId: string, userId: string, id: string) {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      UPDATE notifications
      SET acknowledged_at = COALESCE(acknowledged_at, NOW()), read_at = COALESCE(read_at, NOW())
      WHERE id = ${id} AND user_id = ${userId}
      RETURNING id, read_at, acknowledged_at
    `);
    if (!row) throw new NotFoundException(`Notification ${id} not found.`);
    return row;
  }

  // Closes every pending action-required notification about one resource,
  // escalations included, once the work behind it is finished (e.g. an issue
  // verified and closed). action_required goes to false because the action
  // is genuinely no longer required; acknowledged_at is left alone because
  // no human acknowledged anything, so the record stays honest. Marked read
  // so it stops counting as unread. Notifications already acknowledged are
  // untouched. Returns how many were closed.
  async resolveForResource(companyId: string, resourceType: string, resourceId: string): Promise<number> {
    const rows = await this.db.withTenant(companyId, sql => sql`
      UPDATE notifications
      SET action_required = false, read_at = COALESCE(read_at, NOW())
      WHERE company_id = ${companyId} AND resource_type = ${resourceType} AND resource_id = ${resourceId}
        AND action_required = true AND acknowledged_at IS NULL
      RETURNING id
    `);
    return rows.length;
  }

  // Admin console (master spec section 8): company_admin-gated in the
  // controller via @Roles(), not here -- same split as every other
  // company_admin-only service method in this codebase (e.g.
  // ReportingLinesService.upsert(), which also trusts its controller's
  // @Roles() rather than re-checking the caller's role itself).
  async listEmailDeliveries(companyId: string, query: PaginationQuery) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT d.id, d.to_email, d.status, d.attempts, d.last_attempted_at, d.last_error, d.created_at,
             n.type AS notification_type, n.title AS notification_title,
             COUNT(*) OVER() AS full_count
      FROM notification_email_deliveries d
      JOIN notifications n ON n.id = d.notification_id
      WHERE d.company_id = ${companyId}
      ORDER BY d.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);
    return this.db.paginate(rows, page, perPage);
  }

  async listWhatsAppDeliveries(companyId: string, query: PaginationQuery) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT d.id, '***' || right(d.to_phone, 4) AS to_phone, d.status, d.provider_message_id, d.attempts, d.last_attempted_at, d.last_error, d.created_at,
             n.type AS notification_type, n.title AS notification_title,
             COUNT(*) OVER() AS full_count
      FROM notification_whatsapp_deliveries d
      JOIN notifications n ON n.id = d.notification_id
      WHERE d.company_id = ${companyId}
      ORDER BY d.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);
    return this.db.paginate(rows, page, perPage);
  }
}
