import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { errorMessage } from '../../common/exceptions/error-message';
import { OwnerAlertsService } from '../../common/alerts/owner-alerts.service';
import { RETENTION_DAYS, STATUS_COMPONENTS, type StatusComponentKey } from './status.registry';

export interface ProbeResult { component: StatusComponentKey; ok: boolean; latencyMs: number | null }

const HTTP_TIMEOUT_MS = 8_000;

/**
 * Probes every status-page component every 5 minutes and keeps the result in status_checks.
 *
 * The same dependencies /health/ready checks (database, Redis behind the job queue, object storage), plus the public
 * website and the AI service, each timed. "api" is recorded as up whenever this process runs a probe: when the API is
 * down nothing is written, and the status service counts the missing 5-minute slots as downtime.
 *
 * With more than one API instance only one writes per round: a transaction-scoped advisory lock and a "checked in the
 * last 4 minutes" test keep the history to one row per component per slot.
 */
@Injectable()
export class StatusProbeService {
  private readonly logger = new Logger(StatusProbeService.name);
  /** Last result per component on this instance, so the owner is alerted on a change (down, then back up), not every round. */
  private readonly lastOk = new Map<StatusComponentKey, boolean>();

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    @InjectQueue('image-processing') private readonly queue: Queue,
    private readonly alerts?: OwnerAlertsService,
  ) {}

  private get enabled(): boolean {
    if (process.env.NODE_ENV === 'test') return false;
    return (this.config.get<string>('STATUS_PROBE_ENABLED') ?? 'true').trim().toLowerCase() !== 'false';
  }

  @Cron('*/5 * * * *')
  async scheduledProbe(): Promise<void> {
    if (!this.enabled) return;
    try {
      const results = await this.probeAll();
      this.alertOnChange(results);
      await this.record(results);
    } catch (err) {
      this.logger.warn(`Status probe failed: ${errorMessage(err)}`);
    }
  }

  async probeAll(): Promise<ProbeResult[]> {
    const frontend = (this.config.get<string>('app.frontendUrl') ?? '').replace(/\/+$/, '');
    const ai = (this.config.get<string>('app.aiServiceUrl') ?? '').replace(/\/+$/, '');
    const [database, jobs, storage, website, aiService] = await Promise.all([
      timed('database', () => this.db.ping()),
      timed('jobs', async () => (await this.queue.client.ping()) === 'PONG'),
      timed('storage', () => this.storage.checkConnectivity()),
      frontend ? timed('website', () => httpOk(frontend)) : Promise.resolve(null),
      ai ? timed('ai', () => httpOk(`${ai}/health`)) : Promise.resolve(null),
    ]);
    const api: ProbeResult = { component: 'api', ok: true, latencyMs: null };
    return [website, api, database, storage, jobs, aiService].filter((r): r is ProbeResult => r !== null);
  }

  /**
   * Phone alert to the owner when a component goes down (including one already down when the API starts) and when it
   * recovers. Names are the status page's customer-facing ones; no host name or error text is sent.
   */
  alertOnChange(results: ProbeResult[]): void {
    for (const r of results) {
      const before = this.lastOk.get(r.component);
      this.lastOk.set(r.component, r.ok);
      if (before === r.ok || (before === undefined && r.ok)) continue;
      const name = STATUS_COMPONENTS.find((c) => c.key === r.component)?.name ?? r.component;
      this.alerts?.notify(`status:${r.component}`, r.ok
        ? { title: `M4OS recovered: ${name}`, message: `${name} is answering again.`, priority: 'default', tags: ['white_check_mark'] }
        : { title: `M4OS down: ${name}`, message: `${name} failed its 5-minute health check. Check the engineeringos-api logs in Render.`, priority: 'urgent', tags: ['rotating_light'] });
    }
  }

  /** Writes one round of results. Returns false when another instance already wrote this slot. */
  async record(results: ProbeResult[]): Promise<boolean> {
    if (results.length === 0) return false;
    return this.db.withSystemBypass(async (sql) => {
      const [lock] = await sql`SELECT pg_try_advisory_xact_lock(hashtext('m4os_status_probe')) AS got`;
      if (!(lock as { got: boolean }).got) return false;
      const recent = await sql`SELECT 1 FROM status_checks WHERE checked_at > NOW() - INTERVAL '4 minutes' LIMIT 1`;
      if (recent.length > 0) return false;
      for (const r of results) {
        await sql`INSERT INTO status_checks (component, ok, latency_ms) VALUES (${r.component}, ${r.ok}, ${r.latencyMs})`;
      }
      await sql`DELETE FROM status_checks WHERE checked_at < NOW() - make_interval(days => ${RETENTION_DAYS})`;
      return true;
    });
  }
}

async function timed(component: StatusComponentKey, check: () => Promise<boolean>): Promise<ProbeResult> {
  const start = Date.now();
  let ok = false;
  try {
    ok = await check();
  } catch {
    ok = false;
  }
  return { component, ok, latencyMs: Date.now() - start };
}

/** Up = the server answered with anything below 500 within the timeout (a redirect or a 404 is still "up"). */
export async function httpOk(url: string): Promise<boolean> {
  const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  return res.status < 500;
}
