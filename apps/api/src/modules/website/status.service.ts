import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import {
  CLOSED_STATUSES, HISTORY_DAYS, PROBE_INTERVAL_MINUTES, SLOTS_PER_DAY, STALE_AFTER_MINUTES, STATUS_COMPONENTS,
  stateForImpact, worstState,
  type ComponentState, type IncidentImpact, type IncidentStatus, type StatusComponentKey,
} from './status.registry';
import type { AddIncidentUpdateDto, CreateIncidentDto, EditIncidentDto } from './dto/incident.dto';

export type DayLevel = 'none' | 'ok' | 'minor' | 'major' | 'critical' | 'maintenance';

export interface StatusDay { date: string; uptime: number | null; level: DayLevel; incidents: string[] }
export interface StatusComponentView {
  key: StatusComponentKey; name: string; description: string; state: ComponentState;
  uptime90: number | null; lastCheckedAt: string | null; days: StatusDay[];
}
export interface IncidentUpdateView { id: string; status: IncidentStatus; message: string; createdAt: string }
export interface IncidentView {
  id: string; title: string; impact: IncidentImpact; status: IncidentStatus; components: StatusComponentKey[];
  startedAt: string; resolvedAt: string | null; updatedAt: string; updates: IncidentUpdateView[];
}
export interface StatusSummary {
  overall: ComponentState; generatedAt: string; monitoringSince: string | null; intervalMinutes: number;
  components: StatusComponentView[]; activeIncidents: IncidentView[]; pastIncidents: IncidentView[];
}

interface DayRow { component: string; day: string; total: number; okCount: number }
interface LatestRow { component: string; ok: boolean; checkedAt: Date; rn: number }
interface IncidentRow {
  id: string; title: string; impact: IncidentImpact; status: IncidentStatus; components: string[];
  startedAt: Date; resolvedAt: Date | null; updatedAt: Date;
}
interface UpdateRow { id: string; incidentId: string; status: IncidentStatus; message: string; createdAt: Date }

const CACHE_MS = 30_000;
const DAY_MS = 86_400_000;
const LEVEL_RANK: Record<DayLevel, number> = { none: 0, ok: 1, maintenance: 2, minor: 3, major: 4, critical: 5 };
const iso = (d: Date | string) => new Date(d).toISOString();
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** The 90 UTC dates shown on the uptime bars, oldest first, ending today. */
export function historyDates(now: Date, days = HISTORY_DAYS): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, i) => utcDay(new Date(today - (days - 1 - i) * DAY_MS)));
}

/**
 * Slots the API should have recorded on a given day: from the later of midnight and the first check ever, to the
 * earlier of the next midnight and now. Missing slots are the time the API itself was down.
 */
export function expectedSlots(date: string, firstCheck: Date, now: Date): number {
  const start = Math.max(Date.parse(`${date}T00:00:00Z`), firstCheck.getTime());
  const end = Math.min(Date.parse(`${date}T00:00:00Z`) + DAY_MS, now.getTime());
  if (end <= start) return 0;
  return Math.min(SLOTS_PER_DAY, Math.max(1, Math.floor((end - start) / (PROBE_INTERVAL_MINUTES * 60_000))));
}

/** Live state from the newest checks: one failure is "degraded", two in a row an outage, nothing recent "unknown". */
export function liveState(key: StatusComponentKey, latest: { ok: boolean; checkedAt: Date }[], now: Date): ComponentState {
  if (key === 'api') return 'operational'; // this answer is the API answering
  const [a, b] = latest;
  if (!a || now.getTime() - a.checkedAt.getTime() > STALE_AFTER_MINUTES * 60_000) return 'unknown';
  if (a.ok) return 'operational';
  if (b && !b.ok) return key === 'database' ? 'major_outage' : 'partial_outage';
  return 'degraded';
}

function levelFromUptime(uptime: number | null): DayLevel {
  if (uptime === null) return 'none';
  if (uptime >= 0.999) return 'ok';
  if (uptime >= 0.99) return 'minor';
  if (uptime >= 0.95) return 'major';
  return 'critical';
}
const levelFromImpact = (impact: IncidentImpact): DayLevel => impact;

@Injectable()
export class StatusService {
  private cache: { at: number; value: StatusSummary } | null = null;

  constructor(private readonly db: DatabaseService) {}

  invalidate(): void {
    this.cache = null;
  }

  async summary(now = new Date()): Promise<StatusSummary> {
    if (this.cache && now.getTime() - this.cache.at < CACHE_MS) return this.cache.value;
    const value = await this.build(now);
    this.cache = { at: now.getTime(), value };
    return value;
  }

  private async build(now: Date): Promise<StatusSummary> {
    const { dayRows, latestRows, firstCheck, incidentRows, updateRows } = await this.db.withSystemBypass(async (sql) => {
      const dayRows = await sql<DayRow[]>`
        SELECT component, to_char((checked_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
               count(*)::int AS total, count(*) FILTER (WHERE ok)::int AS ok_count
        FROM status_checks
        WHERE checked_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - make_interval(days => ${HISTORY_DAYS - 1})
        GROUP BY 1, 2`;
      const latestRows = await sql<LatestRow[]>`
        SELECT component, ok, checked_at, rn FROM (
          SELECT component, ok, checked_at, row_number() OVER (PARTITION BY component ORDER BY checked_at DESC) AS rn
          FROM status_checks WHERE checked_at > NOW() - INTERVAL '1 day'
        ) t WHERE rn <= 2 ORDER BY component, rn`;
      const [first] = await sql<{ first: Date | null }[]>`SELECT min(checked_at) AS first FROM status_checks`;
      const incidentRows = await sql<IncidentRow[]>`
        SELECT id, title, impact, status, components, started_at, resolved_at, updated_at
        FROM status_incidents
        WHERE resolved_at IS NULL OR resolved_at >= NOW() - make_interval(days => ${HISTORY_DAYS})
        ORDER BY started_at DESC LIMIT 200`;
      const ids = incidentRows.map((i) => i.id);
      const updateRows = ids.length === 0 ? [] : await sql<UpdateRow[]>`
        SELECT id, incident_id, status, message, created_at FROM status_incident_updates
        WHERE incident_id = ANY(${ids}::uuid[]) ORDER BY created_at DESC`;
      return { dayRows, latestRows, firstCheck: first?.first ?? null, incidentRows, updateRows };
    });

    const incidents = toIncidentViews(incidentRows, updateRows);
    const open = incidents.filter((i) => !CLOSED_STATUSES.has(i.status) && i.status !== 'scheduled');
    const dates = historyDates(now);

    const components: StatusComponentView[] = STATUS_COMPONENTS.map((c) => {
      const latest = latestRows.filter((r) => r.component === c.key).map((r) => ({ ok: r.ok, checkedAt: new Date(r.checkedAt) }));
      const fromIncidents = open.filter((i) => i.components.includes(c.key)).map((i) => stateForImpact(i.impact, i.status));
      const probed = liveState(c.key, latest, now);
      const state = fromIncidents.length ? worstState([probed === 'unknown' ? 'operational' : probed, ...fromIncidents]) : probed;

      let okSum = 0;
      let expectedSum = 0;
      const days: StatusDay[] = dates.map((date) => {
        const row = dayRows.find((r) => r.component === c.key && r.day === date);
        let uptime: number | null = null;
        if (row && row.total > 0) {
          const expected = c.key === 'api' && firstCheck ? Math.max(row.total, expectedSlots(date, new Date(firstCheck), now)) : row.total;
          uptime = Math.min(1, row.okCount / expected);
          okSum += row.okCount;
          expectedSum += expected;
        } else if (c.key === 'api' && firstCheck) {
          // The API recorded nothing on a day it should have: it was down all day (only after monitoring began).
          const expected = expectedSlots(date, new Date(firstCheck), now);
          if (expected > 0) { uptime = 0; expectedSum += expected; }
        }
        const dayStart = Date.parse(`${date}T00:00:00Z`);
        const dayEnd = dayStart + DAY_MS;
        const touching = incidents.filter((i) => i.components.includes(c.key)
          && Date.parse(i.startedAt) < dayEnd && (i.resolvedAt ? Date.parse(i.resolvedAt) : now.getTime()) >= dayStart
          && i.status !== 'scheduled');
        let level = levelFromUptime(uptime);
        for (const i of touching) {
          const l = levelFromImpact(i.impact);
          if (LEVEL_RANK[l] > LEVEL_RANK[level]) level = l;
        }
        return { date, uptime: uptime === null ? null : Math.round(uptime * 100000) / 100000, level, incidents: touching.map((i) => i.title) };
      });
      const last = latest[0]?.checkedAt ?? null;
      return {
        key: c.key, name: c.name, description: c.description, state,
        uptime90: expectedSum > 0 ? Math.round((okSum / expectedSum) * 100000) / 100000 : null,
        lastCheckedAt: last ? iso(last) : null, days,
      };
    });

    const known = components.map((c) => c.state).filter((s) => s !== 'unknown');
    return {
      overall: known.length ? worstState(known) : 'unknown',
      generatedAt: iso(now),
      monitoringSince: firstCheck ? iso(firstCheck) : null,
      intervalMinutes: PROBE_INTERVAL_MINUTES,
      components,
      activeIncidents: incidents.filter((i) => !CLOSED_STATUSES.has(i.status)),
      pastIncidents: incidents.filter((i) => CLOSED_STATUSES.has(i.status)).slice(0, 50),
    };
  }

  // ── Platform Owner: incidents and maintenance notices ────────────────────

  async listIncidents(): Promise<IncidentView[]> {
    return this.db.withSystemBypass(async (sql) => {
      const rows = await sql<IncidentRow[]>`
        SELECT id, title, impact, status, components, started_at, resolved_at, updated_at
        FROM status_incidents ORDER BY started_at DESC LIMIT 200`;
      const ids = rows.map((r) => r.id);
      const updates = ids.length === 0 ? [] : await sql<UpdateRow[]>`
        SELECT id, incident_id, status, message, created_at FROM status_incident_updates
        WHERE incident_id = ANY(${ids}::uuid[]) ORDER BY created_at DESC`;
      return toIncidentViews(rows, updates);
    });
  }

  async createIncident(dto: CreateIncidentDto, userId: string): Promise<IncidentView> {
    const status = dto.status ?? (dto.impact === 'maintenance' ? 'scheduled' : 'investigating');
    const id = await this.db.withSystemBypass(async (sql) => {
      const startedAt = dto.startedAt ? new Date(dto.startedAt) : new Date();
      const resolvedAt = CLOSED_STATUSES.has(status) ? new Date() : null;
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO status_incidents (title, impact, status, components, started_at, resolved_at, created_by)
        VALUES (${dto.title}, ${dto.impact}, ${status}, ${dto.components}::text[], ${startedAt}, ${resolvedAt}, ${userId})
        RETURNING id`;
      await sql`
        INSERT INTO status_incident_updates (incident_id, status, message, created_by)
        VALUES (${row.id}, ${status}, ${dto.message}, ${userId})`;
      return row.id;
    });
    this.invalidate();
    return this.getIncident(id);
  }

  async addUpdate(id: string, dto: AddIncidentUpdateDto, userId: string): Promise<IncidentView> {
    await this.db.withSystemBypass(async (sql) => {
      const closed = CLOSED_STATUSES.has(dto.status);
      const rows = await sql`
        UPDATE status_incidents SET status = ${dto.status}, updated_at = NOW(),
          resolved_at = CASE WHEN ${closed} THEN COALESCE(resolved_at, NOW()) ELSE NULL END
        WHERE id = ${id} RETURNING id`;
      if (rows.length === 0) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'No incident found with that id.' });
      await sql`
        INSERT INTO status_incident_updates (incident_id, status, message, created_by)
        VALUES (${id}, ${dto.status}, ${dto.message}, ${userId})`;
    });
    this.invalidate();
    return this.getIncident(id);
  }

  async editIncident(id: string, dto: EditIncidentDto): Promise<IncidentView> {
    await this.db.withSystemBypass(async (sql) => {
      const rows = await sql`
        UPDATE status_incidents SET
          title = COALESCE(${dto.title ?? null}, title),
          impact = COALESCE(${dto.impact ?? null}, impact),
          components = COALESCE(${dto.components ?? null}::text[], components),
          updated_at = NOW()
        WHERE id = ${id} RETURNING id`;
      if (rows.length === 0) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'No incident found with that id.' });
    });
    this.invalidate();
    return this.getIncident(id);
  }

  async deleteIncident(id: string): Promise<void> {
    const rows = await this.db.withSystemBypass((sql) => sql`DELETE FROM status_incidents WHERE id = ${id} RETURNING id`);
    if (rows.length === 0) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'No incident found with that id.' });
    this.invalidate();
  }

  private async getIncident(id: string): Promise<IncidentView> {
    const found = (await this.listIncidents()).find((i) => i.id === id);
    if (!found) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'No incident found with that id.' });
    return found;
  }
}

export function toIncidentViews(rows: IncidentRow[], updates: UpdateRow[]): IncidentView[] {
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    impact: r.impact,
    status: r.status,
    components: r.components.filter((c): c is StatusComponentKey => STATUS_COMPONENTS.some((s) => s.key === c)),
    startedAt: iso(r.startedAt),
    resolvedAt: r.resolvedAt ? iso(r.resolvedAt) : null,
    updatedAt: iso(r.updatedAt),
    updates: updates.filter((u) => u.incidentId === r.id).map((u) => ({ id: u.id, status: u.status, message: u.message, createdAt: iso(u.createdAt) })),
  }));
}
