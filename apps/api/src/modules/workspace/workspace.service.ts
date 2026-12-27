import { Injectable, BadRequestException, Logger, Optional } from '@nestjs/common';
import type { AgendaItem } from '@engineeringos/types';

export type { AgendaCategory, AgendaItem, WorkspacePreferences } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { rankItems, localNow, dayDiff, zonedMidnightUtc, type WorkItem, type Priority } from './priority-rules';
import { CalendarIntegrationService, CALENDAR_PROVIDERS, type CalendarProvider } from '../workforce/calendar-integration/calendar-integration.service';
import { WorkspacePreferencesService } from './workspace-preferences.service';
import { subcontractorProjects, projectNames } from './workspace-queries';

// The user's own workspace: personal tasks and reminders, saved items, a
// calendar agenda, today's priorities, and search. Every query is scoped to
// the caller's company (withTenant + RLS) and, for personal data, to the
// caller's own user_id: nobody else can read or change them.
//
// Project records are read in place (never copied). Two access rules carry
// over from the project routes, since these /me routes sit outside the
// /projects/:id guards:
//   * a 'subcontractor' project member sees only RFIs on that project
//     (SubcontractorRfiAccessGuard's rule), and only RFIs they raised or
//     were assigned;
//   * project-wide deadlines (not just the caller's own) are only listed
//     for one project at a time, the one the caller is looking at.
//
// This service holds the caller's open work, today's priorities and the
// calendar agenda; preferences, personal tasks, saved items and search
// live in their own Workspace*Service beside it.


const ISSUE_OPEN = ['open', 'assigned', 'in_progress', 'waiting_for_information', 'reopened'];
const DONE_STATES: Record<string, string[]> = {
  issue: ['closed', 'void', 'resolved', 'under_review'],
  rfi: ['answered', 'closed', 'void'],
  snag: ['fixed', 'verified', 'void'],
  qaqc: ['closed', 'pending_confirmation'],
  submittal: ['approved', 'approved_as_noted', 'revise_and_resubmit', 'rejected', 'void'],
  inspection: ['passed', 'passed_with_exceptions', 'failed', 'void'],
};

function toPriority(p: unknown): Priority | null {
  return p === 'critical' || p === 'high' || p === 'medium' || p === 'low' ? p : null;
}

@Injectable()
export class WorkspaceService {
  private readonly logger = new Logger(WorkspaceService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly preferences: WorkspacePreferencesService,
    @Optional() private readonly calendars?: CalendarIntegrationService,
  ) {}

  // ── Connected calendars (Google / Outlook) ───────────────────────────────

  /**
   * The caller's connected-calendar events for [from, to] in their zone,
   * read live (never stored). A provider that fails is reported, not
   * thrown: the rest of the calendar still loads.
   */
  private async externalEvents(companyId: string, userId: string, from: string, to: string, tz: string) {
    const items: AgendaItem[] = [];
    const sources: { provider: CalendarProvider; ok: boolean }[] = [];
    if (!this.calendars) return { items, sources };
    const timeMin = zonedMidnightUtc(from, tz).toISOString();
    const timeMax = zonedMidnightUtc(addDay(to), tz).toISOString();
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const local = (iso: string) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
      return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
    };
    for (const provider of CALENDAR_PROVIDERS) {
      const status = await this.calendars.getStatus(companyId, userId, provider);
      if (!status.connected) continue;
      try {
        const events = await this.calendars.listEvents(companyId, userId, provider, timeMin, timeMax);
        sources.push({ provider, ok: true });
        for (const e of events) {
          const start = e.allDay ? { date: e.start.slice(0, 10), time: null as string | null } : local(e.start);
          if (start.date < from || start.date > to) continue;
          items.push({
            key: `event:${provider}:${e.id}`,
            source: 'event',
            id: e.id,
            category: 'meetings',
            provider,
            title: e.title,
            reference: null,
            date: start.date,
            time: start.time,
            endTime: !e.allDay && e.end ? local(e.end).time : null,
            location: e.location,
            url: e.url,
            status: 'scheduled',
            priority: null,
            done: false,
            mine: true,
            projectId: null,
            projectName: null,
          });
        }
      } catch (err) {
        // Never log token contents; the provider and the failure are enough.
        this.logger.warn(`Calendar ${provider} read failed for a user: ${(err as Error).message}`);
        sources.push({ provider, ok: false });
      }
    }
    return { items, sources };
  }

  // ── Work assigned to or waiting on the caller ────────────────────────────

  /** Every open item that is the caller's to act on, with dates in their timezone. */
  async myOpenWork(companyId: string, userId: string, tz: string, projectId?: string): Promise<WorkItem[]> {
    return this.db.withTenant(companyId, async (sql) => {
      const sub = await subcontractorProjects(sql, userId);
      const pid = projectId ?? null;
      const rows = await sql`
        SELECT * FROM (
          SELECT 'issue' AS source, i.id, i.project_id, i.issue_number AS reference, i.title, i.status::text AS status, i.priority::text AS priority,
                 to_char(i.deadline AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS due_date, to_char(i.deadline AT TIME ZONE ${tz}, 'HH24:MI') AS due_time,
                 'assigned' AS relation, NULL AS record_type
          FROM issues i WHERE i.company_id = ${companyId} AND i.assigned_to = ${userId} AND i.status::text = ANY(${ISSUE_OPEN})
          UNION ALL
          SELECT 'issue', i.id, i.project_id, i.issue_number, i.title, i.status::text, i.priority::text,
                 to_char(i.deadline AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(i.deadline AT TIME ZONE ${tz}, 'HH24:MI'), 'awaiting_review', NULL
          FROM issues i WHERE i.company_id = ${companyId} AND i.created_by = ${userId} AND i.status::text IN ('resolved', 'under_review')
            AND (i.assigned_to IS NULL OR i.assigned_to <> ${userId})
          UNION ALL
          SELECT 'rfi', r.id, r.project_id, r.rfi_number, r.subject, r.status, r.priority,
                 to_char(r.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(r.due_date AT TIME ZONE ${tz}, 'HH24:MI'), 'awaiting_response', NULL
          FROM rfis r WHERE r.company_id = ${companyId} AND r.assigned_to = ${userId} AND r.status = 'open'
          UNION ALL
          SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, s.priority,
                 to_char(s.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(s.due_date AT TIME ZONE ${tz}, 'HH24:MI'), 'assigned', NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND s.assigned_to = ${userId} AND s.status = 'open'
          UNION ALL
          SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, s.priority,
                 to_char(s.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), NULL, 'awaiting_review', NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND s.created_by = ${userId} AND s.status = 'fixed'
          UNION ALL
          SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.priority,
                 to_char(q.due_date, 'YYYY-MM-DD'), NULL, 'assigned', q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND q.assigned_to = ${userId} AND q.status IN ('open', 'reopened')
          UNION ALL
          SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.priority,
                 to_char(q.due_date, 'YYYY-MM-DD'), NULL, 'awaiting_review', q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND q.issued_by = ${userId} AND q.status = 'pending_confirmation'
          UNION ALL
          SELECT 'submittal', m.id, m.project_id, m.submittal_number, m.title, m.status, m.priority,
                 to_char(m.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(m.due_date AT TIME ZONE ${tz}, 'HH24:MI'), 'awaiting_review', NULL
          FROM submittals m WHERE m.company_id = ${companyId} AND m.assigned_to = ${userId} AND m.status IN ('submitted', 'under_review')
          UNION ALL
          SELECT 'inspection', n.id, n.project_id, n.inspection_number, n.title, n.status, NULL,
                 to_char(n.inspection_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(n.inspection_date AT TIME ZONE ${tz}, 'HH24:MI'), 'assigned', NULL
          FROM qa_inspections n WHERE n.company_id = ${companyId} AND n.assigned_to = ${userId} AND n.status IN ('scheduled', 'in_progress')
        ) w
        WHERE (${pid}::uuid IS NULL OR w.project_id = ${pid})
          AND (w.source = 'rfi' OR NOT (w.project_id = ANY(${sub}::uuid[])))
        LIMIT 1000
      `;
      const tasks = await sql`
        SELECT t.id, t.kind, t.project_id, t.title, t.status, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS due_date,
               to_char(t.due_time, 'HH24:MI') AS due_time
        FROM user_tasks t
        WHERE t.company_id = ${companyId} AND t.user_id = ${userId} AND t.status <> 'done'
          AND (${pid}::uuid IS NULL OR t.project_id = ${pid} OR t.project_id IS NULL)
        LIMIT 500
      `;
      const names = await projectNames(sql, companyId, [...rows, ...tasks].map((r) => r.projectId as string | null));
      const items: WorkItem[] = rows.map((r) => ({
        source: r.source as WorkItem['source'],
        id: r.id as string,
        projectId: r.projectId as string,
        projectName: names.get(r.projectId as string) ?? null,
        reference: (r.reference as string | null) ?? null,
        title: r.title as string,
        status: r.status as string,
        priority: toPriority(r.priority),
        dueDate: (r.dueDate as string | null) ?? null,
        // Midnight on a date-only field means "no time given".
        dueTime: r.dueTime && r.dueTime !== '00:00' ? (r.dueTime as string) : null,
        relation: r.relation as WorkItem['relation'],
        recordType: (r.recordType as string | null) ?? null,
      }));
      for (const t of tasks) {
        items.push({
          source: t.kind === 'reminder' ? 'reminder' : 'task',
          id: t.id as string,
          projectId: (t.projectId as string | null) ?? null,
          projectName: t.projectId ? names.get(t.projectId as string) ?? null : null,
          reference: null,
          title: t.title as string,
          status: t.status as string,
          priority: toPriority(t.priority),
          dueDate: (t.dueDate as string | null) ?? null,
          dueTime: (t.dueTime as string | null) ?? null,
          relation: 'own',
        });
      }
      return items;
    });
  }

  async priorities(companyId: string, userId: string, browserTz?: string, projectId?: string, limit = 7, now = new Date()) {
    const tz = await this.preferences.resolveTimeZone(companyId, userId, browserTz);
    const { today, time } = localNow(tz, now);
    const ranked = rankItems(await this.myOpenWork(companyId, userId, tz, projectId), today, time);
    return {
      timezone: tz,
      today,
      generatedAt: now.toISOString(),
      total: ranked.length,
      counts: {
        overdue: ranked.filter((r) => r.dueState === 'overdue').length,
        dueToday: ranked.filter((r) => r.dueState === 'today').length,
      },
      items: ranked.slice(0, limit),
    };
  }

  /** "My workspace": the caller's open work, grouped. */
  async workspace(companyId: string, userId: string, browserTz?: string, projectId?: string, now = new Date()) {
    const tz = await this.preferences.resolveTimeZone(companyId, userId, browserTz);
    const { today, time } = localNow(tz, now);
    const ranked = rankItems(await this.myOpenWork(companyId, userId, tz, projectId), today, time);
    const recent = await this.db.withTenant(companyId, (sql) => sql`
      SELECT 'issue' AS source, i.id, i.project_id, i.issue_number AS reference, i.title, i.updated_at AS at
      FROM issues i WHERE i.company_id = ${companyId} AND i.assigned_to = ${userId} AND i.status::text = ANY(${ISSUE_OPEN})
        AND (${projectId ?? null}::uuid IS NULL OR i.project_id = ${projectId ?? null})
        AND i.updated_at > NOW() - INTERVAL '7 days'
      ORDER BY i.updated_at DESC LIMIT 5
    `);
    const pick = (f: (r: (typeof ranked)[number]) => boolean) => ranked.filter(f);
    return {
      timezone: tz,
      today,
      assigned: pick((r) => r.relation === 'assigned'),
      awaitingReview: pick((r) => r.relation === 'awaiting_review'),
      awaitingResponse: pick((r) => r.relation === 'awaiting_response'),
      dueToday: pick((r) => r.dueState === 'today'),
      overdue: pick((r) => r.dueState === 'overdue'),
      ownTasks: pick((r) => r.relation === 'own'),
      recentlyAssigned: recent,
    };
  }

  // ── Calendar ─────────────────────────────────────────────────────────────

  async agenda(companyId: string, userId: string, q: { from: string; to: string; projectId?: string; tz?: string }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.from) || !/^\d{4}-\d{2}-\d{2}$/.test(q.to)) throw new BadRequestException('from and to must be YYYY-MM-DD');
    const span = dayDiff(q.from, q.to);
    if (span < 0 || span > 62) throw new BadRequestException('The range must be 0 to 62 days');
    const tz = await this.preferences.resolveTimeZone(companyId, userId, q.tz);
    const pid = q.projectId ?? null;
    // Provider calls run alongside, outside the transaction, so no database
    // connection is held while Google or Microsoft answer.
    const externalP = this.externalEvents(companyId, userId, q.from, q.to, tz);
    const base = await this.db.withTenant(companyId, async (sql) => {
      const sub = await subcontractorProjects(sql, userId);
      // The caller's own items across projects, plus (for the one project in
      // view) everyone's deadlines on it. A record's own dates are the only
      // source; nothing is copied into a calendar table.
      const rows = await sql`
        SELECT a.*, to_char(a.local_at, 'YYYY-MM-DD') AS local_date, to_char(a.local_at, 'HH24:MI') AS local_time FROM (
          SELECT 'issue' AS source, i.id, i.project_id, i.issue_number AS reference, i.title, i.status::text AS status, i.priority::text AS priority,
                 (i.deadline AT TIME ZONE ${tz}) AS local_at, i.assigned_to = ${userId} AS mine, NULL AS record_type
          FROM issues i WHERE i.company_id = ${companyId} AND i.deadline IS NOT NULL AND i.status::text <> 'void'
            AND (i.assigned_to = ${userId} OR i.project_id = ${pid})
          UNION ALL
          SELECT 'rfi', r.id, r.project_id, r.rfi_number, r.subject, r.status, r.priority, (r.due_date AT TIME ZONE ${tz}), r.assigned_to = ${userId}, NULL
          FROM rfis r WHERE r.company_id = ${companyId} AND r.due_date IS NOT NULL AND r.status <> 'void'
            AND (r.assigned_to = ${userId} OR r.created_by = ${userId} OR (r.project_id = ${pid} AND NOT (r.project_id = ANY(${sub}::uuid[]))))
          UNION ALL
          SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, s.priority, (s.due_date AT TIME ZONE ${tz}), s.assigned_to = ${userId}, NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND s.due_date IS NOT NULL AND s.status <> 'void'
            AND (s.assigned_to = ${userId} OR s.project_id = ${pid})
          UNION ALL
          SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.priority, q.due_date::timestamp, q.assigned_to = ${userId}, q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND q.due_date IS NOT NULL
            AND (q.assigned_to = ${userId} OR q.project_id = ${pid})
          UNION ALL
          SELECT 'submittal', m.id, m.project_id, m.submittal_number, m.title, m.status, m.priority, (m.due_date AT TIME ZONE ${tz}), m.assigned_to = ${userId}, NULL
          FROM submittals m WHERE m.company_id = ${companyId} AND m.due_date IS NOT NULL AND m.status <> 'void'
            AND (m.assigned_to = ${userId} OR m.project_id = ${pid})
          UNION ALL
          SELECT 'inspection', n.id, n.project_id, n.inspection_number, n.title, n.status, NULL, (n.inspection_date AT TIME ZONE ${tz}), n.assigned_to = ${userId}, NULL
          FROM qa_inspections n WHERE n.company_id = ${companyId} AND n.inspection_date IS NOT NULL AND n.status <> 'void'
            AND (n.assigned_to = ${userId} OR n.project_id = ${pid})
        ) a
        WHERE a.local_at >= ${q.from}::date AND a.local_at < (${q.to}::date + 1)
          AND (a.source = 'rfi' OR NOT (a.project_id = ANY(${sub}::uuid[])))
        ORDER BY a.local_at
        LIMIT 1000
      `;
      const tasks = await sql`
        SELECT t.id, t.kind, t.project_id, t.title, t.status, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS due_date, to_char(t.due_time, 'HH24:MI') AS due_time,
               (t.assigned_by IS NOT NULL AND t.assigned_by <> t.user_id) AS received
        FROM user_tasks t
        WHERE t.company_id = ${companyId} AND t.user_id = ${userId} AND t.due_date BETWEEN ${q.from}::date AND ${q.to}::date
        ORDER BY t.due_date, t.due_time NULLS LAST
        LIMIT 500
      `;
      const names = await projectNames(sql, companyId, [...rows, ...tasks].map((r) => r.projectId as string | null));
      const items: AgendaItem[] = [];
      for (const r of rows) {
        // Formatted in SQL, already in the user's zone.
        const date = r.localDate as string;
        const hhmm = r.localTime as string;
        const source = r.source as AgendaItem['source'];
        const done = (DONE_STATES[source] ?? []).includes(r.status as string);
        items.push({
          key: `${source}:${r.id}`,
          source,
          id: r.id as string,
          category: source === 'inspection' ? 'inspections' : r.mine ? 'my_tasks' : 'project_deadlines',
          title: r.title as string,
          reference: (r.reference as string | null) ?? null,
          date,
          time: hhmm === '00:00' ? null : hhmm,
          status: r.status as string,
          priority: toPriority(r.priority),
          done,
          mine: Boolean(r.mine),
          projectId: r.projectId as string,
          projectName: names.get(r.projectId as string) ?? null,
          recordType: (r.recordType as string | null) ?? null,
        });
      }
      for (const t of tasks) {
        items.push({
          key: `task:${t.id}`,
          source: t.kind === 'reminder' ? 'reminder' : 'task',
          id: t.id as string,
          category: t.kind === 'reminder' ? 'reminders' : 'my_tasks',
          title: t.title as string,
          reference: null,
          date: t.dueDate as string,
          time: (t.dueTime as string | null) ?? null,
          status: t.status as string,
          priority: toPriority(t.priority),
          done: t.status === 'done',
          mine: true,
          received: Boolean(t.received),
          projectId: (t.projectId as string | null) ?? null,
          projectName: t.projectId ? names.get(t.projectId as string) ?? null : null,
        });
      }
      return items;
    });
    // Meetings come only from a calendar the user connected themselves;
    // RealityCapture has no meeting records of its own to invent from.
    const external = await externalP;
    const items = [...base, ...external.items]
      .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'));
    return { timezone: tz, from: q.from, to: q.to, meetingsAvailable: external.sources.length > 0, calendars: external.sources, items };
  }
}

function addDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}
