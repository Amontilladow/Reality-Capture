import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import type { DocumentCategory } from '@engineeringos/types';
import { DatabaseService } from '../../../database/database.service';
import { NotificationsService, type NotificationPriority } from '../../notifications/notifications.service';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { NOTIFICATION_WHATSAPP_QUEUE, NOTIFICATION_WHATSAPP_JOB_NAME, type NotificationWhatsAppJobData } from '../../notifications/notification-whatsapp.constants';
import { batchSummaryMessage, describeEvent, drawingLink, eventFooter, singleEventMessage, toTemplateParam, type DrawingEventView } from './drawing-change-messages';
import { normalizeE164 } from '../../notifications/whatsapp-phone';
import { inspectDrawingOutboxSchema } from '../../../database/drawing-outbox-schema';
import { errorMessage } from '../../../common/exceptions/error-message';

// ══════════════════════════════════════════════════════════════════════════
// Turns COMMITTED drawing change events into notifications.
//
// Recipients: the SNAPSHOT of the project's active members taken in the same transaction as the event
// (drawing_change_event_recipients). Nothing else qualifies a person: not the company role, not management-team
// membership, not a permission grant, not working on another project, not joining the project later.
//
// Channels per recipient:
//   in-app   : always, one row per (user, event); the unique (user_id, event_id) index makes a retry a no-op.
//   WhatsApp : only with an explicit consent record, valid number and a configured Business API.
//              Consent is the only control: a per-drawing mute never overrides it. One message per (project, operation, user): a single event gets a
//              concise message, a bulk operation gets ONE summary however many drawings changed.
// External calls (the WhatsApp API) never run inside a database transaction here: events are claimed in a
// short transaction, delivery rows are created, and a separate worker performs the send.
// ══════════════════════════════════════════════════════════════════════════

export const MAX_EVENT_ATTEMPTS = 5;
const BATCH_QUIET_SECONDS = 120;   // a bulk operation with no new event for this long is considered finished
const SINGLE_GRACE_SECONDS = 20;   // sweeper picks up an un-flushed single event after this

export type WhatsAppSkipReason =
  | 'skipped_not_configured' | 'skipped_no_consent' | 'skipped_opted_out' | 'skipped_invalid_phone' | 'skipped_inactive_user';

interface ClaimedEvent {
  id: string; projectId: string; drawingId: string; batchId: string | null; eventType: DrawingEventView['eventType'];
  drawingNumber: string; drawingTitle: string | null; fromRevision: string | null; toRevision: string | null;
  fromStatus: string | null; toStatus: string | null; fromClassification: string | null; toClassification: string | null;
  sourceProvider: string | null; actorUserId: string | null; actorLabel: string | null; occurredAt: string; actorName: string | null;
  documentCategory?: DocumentCategory | null;
}
interface ConsentRow { userId: string; optedIn: boolean; phoneE164: string | null; optedOutAt: string | null }

export interface ProcessSummary { events: number; notificationsCreated: number; whatsappQueued: number; failedProjects: number }
export interface FlushScope { batchId?: string | null; sweep?: boolean }

const HIGH_PRIORITY_STATUSES = new Set(['SUPERSEDED', 'REJECTED', 'WITHDRAWN', 'REVISE_RESUBMIT']);

@Injectable()
export class DrawingChangeNotificationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DrawingChangeNotificationService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly whatsapp: WhatsAppService,
    private readonly config: ConfigService,
    @InjectQueue(NOTIFICATION_WHATSAPP_QUEUE) private readonly whatsappQueue: Queue<NotificationWhatsAppJobData>,
  ) {}

  // Claims eligible events in ONE short transaction (status -> 'processing'); no lock is held afterwards.
  private async claim(companyId: string, scope: FlushScope): Promise<ClaimedEvent[]> {
    return this.db.withTenant(companyId, sql => sql<ClaimedEvent[]>`
      WITH eligible AS (
        SELECT e.id FROM drawing_change_events e
        WHERE e.company_id = ${companyId}
          AND (e.status = 'pending'
               OR (e.status = 'failed' AND e.attempts < ${MAX_EVENT_ATTEMPTS})
               OR (e.status = 'processing' AND e.processed_at < now() - interval '5 minutes'))
          AND (${scope.batchId ?? null}::uuid IS NULL OR e.batch_id = ${scope.batchId ?? null}::uuid)
          AND (NOT ${scope.sweep === true} OR (
                (e.batch_id IS NULL AND e.occurred_at < now() - make_interval(secs => ${SINGLE_GRACE_SECONDS}))
                OR (e.batch_id IS NOT NULL AND e.batch_id IN (
                      SELECT b.batch_id FROM drawing_change_events b
                      WHERE b.company_id = ${companyId} AND b.batch_id IS NOT NULL AND b.status IN ('pending', 'failed', 'processing')
                      GROUP BY b.batch_id HAVING max(b.occurred_at) < now() - make_interval(secs => ${BATCH_QUIET_SECONDS})))))
        ORDER BY e.occurred_at
        LIMIT 1000
        FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE drawing_change_events e SET status = 'processing', attempts = e.attempts + 1, processed_at = now()
        FROM eligible WHERE e.id = eligible.id RETURNING e.*
      )
      SELECT c.id, c.project_id, c.drawing_id, c.batch_id, c.event_type, c.drawing_number, c.drawing_title, c.from_revision, c.to_revision,
             c.from_status, c.to_status, c.from_classification, c.to_classification, c.source_provider, c.actor_user_id, c.actor_label, c.occurred_at,
             NULLIF(btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '') AS actor_name,
             sd.document_category
      FROM claimed c LEFT JOIN users u ON u.id = c.actor_user_id
      LEFT JOIN site_drawings sd ON sd.id = c.drawing_id
      ORDER BY c.occurred_at
    `);
  }

  async processPending(companyId: string, scope: FlushScope = {}): Promise<ProcessSummary> {
    const claimed = await this.claim(companyId, scope);
    const summary: ProcessSummary = { events: claimed.length, notificationsCreated: 0, whatsappQueued: 0, failedProjects: 0 };
    const byProject = new Map<string, ClaimedEvent[]>();
    for (const e of claimed) byProject.set(e.projectId, [...(byProject.get(e.projectId) ?? []), e]);

    for (const [projectId, events] of byProject) {
      try {
        const r = await this.processProject(companyId, projectId, events);
        summary.notificationsCreated += r.notificationsCreated;
        summary.whatsappQueued += r.whatsappQueued;
        await this.db.withTenant(companyId, sql => sql`
          UPDATE drawing_change_events SET status = 'processed', processed_at = now(), last_error = NULL WHERE id = ANY(${events.map((e) => e.id)})
        `);
      } catch (err) {
        summary.failedProjects++;
        const message = (errorMessage(err)).slice(0, 500);
        this.logger.warn(`Drawing change events for project ${projectId} failed (will retry): ${message}`);
        await this.db.withTenant(companyId, sql => sql`
          UPDATE drawing_change_events SET status = 'failed', last_error = ${message} WHERE id = ANY(${events.map((e) => e.id)})
        `);
      }
    }
    return summary;
  }

  private async processProject(companyId: string, projectId: string, events: ClaimedEvent[]): Promise<{ notificationsCreated: number; whatsappQueued: number }> {
    const [project] = await this.db.withTenant(companyId, sql => sql`SELECT name FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`);
    const projectName = (project?.name as string | undefined) ?? 'Project';
    // THE recipient rule, applied at the moment of the change and stored with the event: the project's active
    // membership AT THAT TIME (see recordDrawingChange). Delivery never re-reads the live membership, so a member
    // added later receives nothing for an earlier event and one removed later still receives theirs.
    const snapshot = await this.db.withTenant(companyId, sql => sql<{ eventId: string; userId: string; activeNow: boolean }[]>`
      SELECT r.event_id, r.user_id, u.is_active AS active_now
      FROM drawing_change_event_recipients r JOIN users u ON u.id = r.user_id
      WHERE r.company_id = ${companyId} AND r.event_id = ANY(${events.map((e) => e.id)}) AND r.in_app_status IN ('pending', 'created')
    `);
    const recipientsOf = new Map<string, Set<string>>();
    const activeNow = new Map<string, boolean>();
    for (const r of snapshot) {
      recipientsOf.set(r.eventId, (recipientsOf.get(r.eventId) ?? new Set()).add(r.userId));
      activeNow.set(r.userId, r.activeNow);
    }
    const userIds = [...activeNow.keys()].sort();
    const consent = new Map((await this.db.withTenant(companyId, sql => sql<ConsentRow[]>`
      SELECT user_id, opted_in, phone_e164, opted_out_at FROM user_whatsapp_consent WHERE user_id = ANY(${userIds})
    `)).map((c) => [c.userId, c]));
    // A per-drawing mute silences ONLY the optional email/push extras. It never touches the mandatory in-app
    // notification and never overrides WhatsApp consent (consent alone controls WhatsApp).
    const mutes = await this.db.withTenant(companyId, sql => sql<{ drawingId: string; userId: string }[]>`
      SELECT drawing_id, user_id FROM site_drawing_notification_mutes WHERE project_id = ${projectId} AND user_id = ANY(${userIds})
    `);
    const muted = new Set(mutes.map((m) => `${m.userId}|${m.drawingId}`));
    const waConfigured = this.whatsapp.isConfigured();
    const frontendUrl = this.config.get<string>('app.frontendUrl') ?? 'http://localhost:5173';

    // One aggregation group per bulk operation; every unbatched event is its own group.
    const groups = new Map<string, ClaimedEvent[]>();
    for (const e of events) groups.set(e.batchId ?? e.id, [...(groups.get(e.batchId ?? e.id) ?? []), e]);

    let notificationsCreated = 0;
    let whatsappQueued = 0;

    for (const [groupKey, group] of groups) {
      const viewById = new Map(group.map((e) => [e.id, { ...e, actorName: e.actorName ?? e.actorLabel } as DrawingEventView]));

      for (let i = 0; i < userIds.length; i += 10) {
        await Promise.all(userIds.slice(i, i + 10).map(async (userId) => {
          // Only the events this person was a member for when they happened.
          const mine = group.filter((e) => recipientsOf.get(e.id)?.has(userId));
          if (mine.length === 0) return;
          const bulk = mine.length > 1;
          const anchors: { event: ClaimedEvent; notificationId: string }[] = [];
          for (const e of mine) {
            const view = viewById.get(e.id)!;
            const { title, body } = this.inAppText(view, projectName);
            const priority: NotificationPriority = !bulk && e.toStatus && HIGH_PRIORITY_STATUSES.has(e.toStatus) && e.eventType !== 'drawing_created' ? 'high' : 'normal';
            const { id, created } = await this.notifications.createForDrawingEvent(companyId, {
              userId, type: this.typeOf(e.eventType), title, body, resourceType: 'site_drawing', resourceId: e.drawingId, projectId,
              createdBy: e.actorUserId, priority, eventId: e.id, groupKey: bulk ? groupKey : null,
              secondaryChannels: !bulk && !muted.has(`${userId}|${e.drawingId}`),
            });
            if (created) notificationsCreated++;
            anchors.push({ event: e, notificationId: id });
          }

          // ── WhatsApp: one decision per (user, group), governed by consent alone ──
          const wa = activeNow.get(userId) === false
            ? { reason: 'skipped_inactive_user' as WhatsAppSkipReason, phone: null }
            : this.whatsappDecision(userId, consent.get(userId), waConfigured);
          const reason: WhatsAppSkipReason | null = wa.reason;
          let deliveryId: string | null = null;
          if (!reason && wa.phone) {
            const views = mine.map((e) => viewById.get(e.id)!);
            const msg = views.length === 1
              ? singleEventMessage(views[0], projectName, drawingLink(frontendUrl, projectId, views[0].drawingId, views[0].documentCategory))
              : batchSummaryMessage({ events: views, projectName, link: drawingLink(frontendUrl, projectId), actorName: views[0].actorName });
            deliveryId = await this.queueWhatsApp(companyId, projectId, userId, groupKey, anchors[0].notificationId, wa.phone, views.length, msg);
            if (deliveryId) whatsappQueued++;
          }
          for (const a of anchors) {
            await this.recordRecipient(companyId, a.event, userId, 'created', a.notificationId, reason ?? (bulk ? 'aggregated' : 'queued'), reason ? null : deliveryId);
          }
        }));
      }
    }
    return { notificationsCreated, whatsappQueued };
  }

  private whatsappDecision(userId: string, c: ConsentRow | undefined, configured: boolean): { reason: WhatsAppSkipReason | null; phone: string | null } {
    if (!configured) return { reason: 'skipped_not_configured', phone: null };
    if (!c) return { reason: 'skipped_no_consent', phone: null };
    if (!c.optedIn) return { reason: c.optedOutAt ? 'skipped_opted_out' : 'skipped_no_consent', phone: null };
    const phone = normalizeE164(c.phoneE164 ? `+${c.phoneE164.replace(/^\+/, '')}` : null);
    if (!phone) return { reason: 'skipped_invalid_phone', phone: null };
    return { reason: null, phone };
  }

  // Creates (once) the delivery row for this (project, operation, user) and hands it to the WhatsApp worker.
  private async queueWhatsApp(
    companyId: string, projectId: string, userId: string, groupKey: string, notificationId: string, phone: string, eventCount: number,
    msg: { title: string; body: string },
  ): Promise<string | null> {
    const dispatchKey = `${companyId}|${projectId}|${groupKey}|${userId}|drawing-change`;
    const [inserted] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO notification_whatsapp_deliveries
        (company_id, notification_id, to_phone, dispatch_key, kind, event_count, message_title, message_body, project_id, user_id)
      VALUES (${companyId}, ${notificationId}, ${phone}, ${dispatchKey}, ${eventCount > 1 ? 'batch_summary' : 'drawing_change'}, ${eventCount},
              ${toTemplateParam(msg.title, 200)}, ${toTemplateParam(msg.body, 900)}, ${projectId}, ${userId})
      ON CONFLICT (dispatch_key) WHERE dispatch_key IS NOT NULL DO NOTHING
      RETURNING id
    `);
    let deliveryId = inserted?.id as string | undefined;
    if (!deliveryId) {
      // A retry of the same group: re-use the row; only a still-pending one is (re-)queued.
      const [existing] = await this.db.withTenant(companyId, sql => sql`SELECT id, status FROM notification_whatsapp_deliveries WHERE dispatch_key = ${dispatchKey}`);
      if (!existing || existing.status !== 'pending') return null;
      deliveryId = existing.id as string;
    }
    try {
      // A stable jobId means "enqueue" is idempotent too.
      await this.whatsappQueue.add(NOTIFICATION_WHATSAPP_JOB_NAME, { companyId, deliveryId }, { jobId: `wa-${deliveryId}` });
    } catch (err) {
      this.logger.warn(`Could not enqueue WhatsApp delivery ${deliveryId}: ${errorMessage(err)}`);
      return null; // row stays 'pending'; the sweeper re-queues it
    }
    return inserted ? deliveryId : null;
  }

  // Records the outcome on the recipient's SNAPSHOT row (created with the event, in the change's transaction).
  private async recordRecipient(
    companyId: string, e: ClaimedEvent, userId: string,
    inApp: 'created', notificationId: string | null,
    whatsappStatus: 'queued' | 'aggregated' | WhatsAppSkipReason, deliveryId: string | null,
  ): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE drawing_change_event_recipients
      SET in_app_status = ${inApp}, notification_id = ${notificationId}, whatsapp_status = ${whatsappStatus},
          whatsapp_delivery_id = COALESCE(${deliveryId}, whatsapp_delivery_id), resolved_at = now()
      WHERE event_id = ${e.id} AND user_id = ${userId}
    `);
  }

  private typeOf(t: DrawingEventView['eventType']): string {
    return t === 'drawing_created' ? 'site_drawing_added'
      : t === 'revision_changed' || t === 'historical_revision_added' ? 'site_drawing_revision_added'
      : t === 'workflow_status_changed' ? 'site_drawing_status_changed' : 'site_drawing_classification_changed';
  }

  private inAppText(v: DrawingEventView, projectName: string): { title: string; body: string } {
    const { headline, detail } = describeEvent(v);
    return { title: `${projectName}: ${headline}`, body: `${detail} ${eventFooter(v)}.` };
  }

  // ── Maintenance (run by the sweeper) ──────────────────────────────────────

  private lastSchemaAlertAt = 0;

  // Startup diagnostic only: log (never crash, never migrate) when migration 115 is not in place.
  async onApplicationBootstrap(): Promise<void> {
    try { await this.outboxSchemaReady(); } catch (err) {
      this.logger.warn(`Could not inspect the drawing notification schema at startup: ${errorMessage(err)}`);
    }
  }

  // The outbox is only usable with migration 115 fully applied. If it is not, say so loudly (at most every ten
  // minutes) instead of failing every minute with a bare SQL error. Nothing is delivered and nothing is lost:
  // there can be no events without the schema, and the application never applies migrations itself.
  async outboxSchemaReady(): Promise<boolean> {
    const report = await this.db.withSystemBypass((sql) => inspectDrawingOutboxSchema(sql));
    if (!report.ok && Date.now() - this.lastSchemaAlertAt > 10 * 60 * 1000) {
      this.lastSchemaAlertAt = Date.now();
      this.logger.error(`Drawing notification schema is missing or incomplete (migration 115): ${report.missing.join('; ')}. Drawing changes are refused until an operator applies migrations 114 and 115.`);
    }
    return report.ok;
  }

  async sweepAll(): Promise<{ companies: number }> {
    if (!(await this.outboxSchemaReady())) return { companies: 0 };
    const companies = await this.db.withSystemBypass(sql => sql<{ companyId: string }[]>`
      SELECT DISTINCT company_id FROM drawing_change_events
      WHERE status IN ('pending', 'failed', 'processing') AND attempts < ${MAX_EVENT_ATTEMPTS + 1}
    `);
    for (const { companyId } of companies) await this.processPending(companyId, { sweep: true });
    // A send that was claimed but whose outcome was never recorded (worker died mid-call) is NEVER re-sent
    // automatically (that could message a person twice); it is marked 'unknown' for an administrator.
    await this.db.withSystemBypass(sql => sql`
      UPDATE notification_whatsapp_deliveries SET status = 'unknown', last_error = 'Outcome not recorded after the send was claimed; not retried to avoid a duplicate message.'
      WHERE status = 'sending' AND last_attempted_at < now() - interval '10 minutes'
    `);
    // A pending delivery whose queue job was lost (Redis restart) is queued again, for one day only: a message
    // older than that is out of date and must not reach a person's phone.
    const stuck = await this.db.withSystemBypass(sql => sql<{ id: string; companyId: string }[]>`
      SELECT id, company_id FROM notification_whatsapp_deliveries WHERE status = 'pending' AND dispatch_key IS NOT NULL AND created_at < now() - interval '2 minutes'
        AND created_at > now() - interval '24 hours' LIMIT 200
    `);
    for (const d of stuck) {
      try { await this.whatsappQueue.add(NOTIFICATION_WHATSAPP_JOB_NAME, { companyId: d.companyId, deliveryId: d.id }, { jobId: `wa-${d.id}` }); } catch { /* next sweep */ }
    }
    return { companies: companies.length };
  }

  // Administrator diagnosis: why did / didn't each project member get this event?
  async explainEvent(companyId: string, eventId: string) {
    const [event] = await this.db.withTenant(companyId, sql => sql`
      SELECT id, project_id, drawing_id, batch_id, event_type, drawing_number, from_revision, to_revision, from_status, to_status,
             from_classification, to_classification, actor_user_id, actor_label, occurred_at, status, attempts, last_error
      FROM drawing_change_events WHERE id = ${eventId} AND company_id = ${companyId}
    `);
    if (!event) return null;
    const recipients = await this.db.withTenant(companyId, sql => sql`
      SELECT r.user_id, u.first_name, u.last_name, r.in_app_status, r.notification_id, r.whatsapp_status, r.whatsapp_delivery_id,
             d.status AS delivery_status, d.provider_message_id, d.attempts AS delivery_attempts, d.permanent_failure, d.last_error AS delivery_error
      FROM drawing_change_event_recipients r
      JOIN users u ON u.id = r.user_id
      LEFT JOIN notification_whatsapp_deliveries d ON d.id = r.whatsapp_delivery_id
      WHERE r.event_id = ${eventId} AND r.company_id = ${companyId}
      ORDER BY u.last_name, u.first_name
    `);
    return { event, recipients };
  }
}
