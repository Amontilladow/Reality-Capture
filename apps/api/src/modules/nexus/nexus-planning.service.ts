import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import type { TransactionSql } from 'postgres';
import type { NexusActivity, NexusOverview, NexusSchedule, NexusScheduleRevision, NexusSimulation } from '@engineeringos/types';
import { asJson, DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { NexusFilesService } from './nexus-files.service';
import { chunks, lockProject, ts } from './nexus-common';
import { parseScheduleFile } from './parsers';
import { ScheduleParseError, type ParsedSchedule } from './parsers/schedule-model';
import { runCpm } from './engine/cpm';
import { scheduleHealth } from './engine/health';
import { actualPercent, compareRevisions, plannedCurve, plannedPercent, type ComparableActivity, type ProgressActivity } from './engine/progress';

const NEAR_CRITICAL_DAYS = 10;

interface ActivityRow {
  extId: string; code: string; name: string; wbsExtId: string | null; type: NexusActivity['type'];
  originalDurationH: string; remainingDurationH: string; plannedStart: string | null; plannedFinish: string | null;
  actualStart: string | null; actualFinish: string | null; earlyStart: string | null; earlyFinish: string | null;
  totalFloatH: string | null; freeFloatH: string | null; srcTotalFloatH: string | null; isCritical: boolean;
  pct: string; hoursPerDay: string | null; constraintType: string | null; cost: string;
}

const days = (hours: string | number | null, hpd: number): number | null => (hours === null ? null : Math.round((Number(hours) / hpd) * 10) / 10);
const dayDiff = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);
const today = () => new Date().toISOString().slice(0, 10);

@Injectable()
export class NexusPlanningService {
  constructor(private readonly db: DatabaseService, private readonly files: NexusFilesService) {}

  async importSchedule(companyId: string, projectId: string, userId: string, dto: { storageKey: string; fileName: string; name?: string }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    const buffer = await this.files.read(companyId, projectId, dto.storageKey);
    let schedule: ParsedSchedule;
    try {
      schedule = parseScheduleFile(dto.fileName, buffer);
    } catch (error) {
      if (error instanceof ScheduleParseError) throw new BadRequestException(error.message);
      throw error;
    }
    const cpm = runCpm(schedule);
    const warnings = [...schedule.warnings, ...cpm.warnings];
    const sha = createHash('sha256').update(buffer).digest('hex');
    const cost = new Map<string, number>();
    for (const a of schedule.assignments) cost.set(a.activityExtId, (cost.get(a.activityExtId) ?? 0) + a.cost);

    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const [same] = await sql`SELECT revision_no FROM nexus_schedule_revisions WHERE project_id = ${projectId} AND file_sha256 = ${sha} ORDER BY revision_no DESC LIMIT 1`;
      if (same) warnings.push(`This file is identical to revision ${same.revisionNo}.`);
      const [{ next }] = await sql`SELECT COALESCE(MAX(revision_no), 0) + 1 AS next FROM nexus_schedule_revisions WHERE project_id = ${projectId}`;
      const [revision] = await sql`
        INSERT INTO nexus_schedule_revisions (company_id, project_id, revision_no, source, name, file_name, storage_key, file_sha256, data_date, project_finish, warnings, imported_by)
        VALUES (${companyId}, ${projectId}, ${next}, ${schedule.source}, ${dto.name?.trim() || schedule.projectName}, ${dto.fileName}, ${dto.storageKey}, ${sha},
                ${ts(schedule.dataDate)}, ${ts(cpm.projectFinish)}, ${sql.json(asJson(warnings))}, ${userId})
        RETURNING id, revision_no`;
      const revisionId = revision.id as string;
      await this.insertSchedule(sql, companyId, revisionId, schedule, cpm.results, cost);
      return { id: revisionId, revisionNo: revision.revisionNo as number, warnings, activities: schedule.activities.length, relationships: schedule.relationships.length };
    });
  }

  private async insertSchedule(sql: TransactionSql, companyId: string, revisionId: string, s: ParsedSchedule, cpm: ReturnType<typeof runCpm>['results'], cost: Map<string, number>) {
    const own = { revisionId, companyId };
    for (const c of s.calendars) {
      await sql`INSERT INTO nexus_calendars (revision_id, company_id, ext_id, name, hours_per_day, weekdays, holidays, extra_days)
        VALUES (${revisionId}, ${companyId}, ${c.extId}, ${c.name}, ${c.hoursPerDay}, ${c.weekdays}, ${c.holidays}, ${c.extraDays}) ON CONFLICT DO NOTHING`;
    }
    for (const part of chunks(s.wbs.map((w) => ({ ...own, extId: w.extId, parentExtId: w.parentExtId, code: w.code.slice(0, 255), name: w.name.slice(0, 500), seq: w.seq })))) {
      await sql`INSERT INTO nexus_wbs ${sql(part)}`;
    }
    const rows = s.activities.map((a) => {
      const r = cpm.get(a.extId);
      return {
        ...own, extId: a.extId, code: a.code.slice(0, 100), name: a.name.slice(0, 500), wbsExtId: a.wbsExtId, calendarExtId: a.calendarExtId,
        type: a.type, originalDurationH: a.originalDurationH, remainingDurationH: a.remainingDurationH,
        plannedStart: ts(a.plannedStart), plannedFinish: ts(a.plannedFinish), actualStart: ts(a.actualStart), actualFinish: ts(a.actualFinish),
        srcEarlyStart: ts(a.srcEarlyStart), srcEarlyFinish: ts(a.srcEarlyFinish), srcTotalFloatH: a.srcTotalFloatH,
        earlyStart: ts(r?.earlyStart ?? a.srcEarlyStart), earlyFinish: ts(r?.earlyFinish ?? a.srcEarlyFinish),
        lateStart: ts(r?.lateStart ?? null), lateFinish: ts(r?.lateFinish ?? null),
        totalFloatH: r?.totalFloatH ?? null, freeFloatH: r?.freeFloatH ?? null, isCritical: r?.isCritical ?? false,
        pct: Math.round(a.pct * 100) / 100, constraintType: a.constraintType, constraintDate: ts(a.constraintDate), cost: cost.get(a.extId) ?? 0,
      };
    });
    for (const part of chunks(rows)) await sql`INSERT INTO nexus_activities ${sql(part)}`;
    for (const part of chunks(s.relationships.map((r) => ({ ...own, predExtId: r.predExtId, succExtId: r.succExtId, type: r.type, lagH: r.lagH })))) {
      await sql`INSERT INTO nexus_relationships ${sql(part)}`;
    }
    for (const part of chunks(s.resources.map((r) => ({ ...own, extId: r.extId, name: r.name.slice(0, 255) })))) await sql`INSERT INTO nexus_resources ${sql(part)}`;
    for (const part of chunks(s.assignments.map((a) => ({ ...own, ...a })))) await sql`INSERT INTO nexus_assignments ${sql(part)}`;
  }

  listRevisions(companyId: string, projectId: string): Promise<NexusScheduleRevision[]> {
    return this.db.withTenant(companyId, (sql) => this.revisions(sql, projectId));
  }

  private async revisions(sql: TransactionSql, projectId: string): Promise<NexusScheduleRevision[]> {
    const rows = await sql`
      SELECT r.id, r.revision_no, r.source, r.name, r.file_name, r.warnings, r.is_baseline, r.baseline_approved_at, r.created_at,
             to_char(r.data_date, 'YYYY-MM-DD HH24:MI') AS data_date, to_char(r.project_finish, 'YYYY-MM-DD HH24:MI') AS project_finish,
             u.first_name || ' ' || u.last_name AS imported_by_name,
             (SELECT COUNT(*)::int FROM nexus_activities a WHERE a.revision_id = r.id) AS activity_count
      FROM nexus_schedule_revisions r LEFT JOIN users u ON u.id = r.imported_by
      WHERE r.project_id = ${projectId} ORDER BY r.revision_no DESC`;
    return rows as unknown as NexusScheduleRevision[];
  }

  /** The approved baseline is the one most recently approved. */
  private baselineOf(revisions: NexusScheduleRevision[]): NexusScheduleRevision | null {
    return revisions.filter((r) => r.isBaseline).sort((a, b) => new Date(b.baselineApprovedAt!).getTime() - new Date(a.baselineApprovedAt!).getTime())[0] ?? null;
  }

  async approveBaseline(companyId: string, projectId: string, revisionId: string, userId: string) {
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      UPDATE nexus_schedule_revisions SET is_baseline = true, baseline_approved_by = ${userId}, baseline_approved_at = NOW()
      WHERE id = ${revisionId} AND project_id = ${projectId} AND NOT is_baseline RETURNING id`);
    if (!rows.length) throw new BadRequestException('This revision does not exist or is already an approved baseline.');
    return { approved: true };
  }

  /** Activities of one revision, with later manual progress updates applied. */
  private async activities(sql: TransactionSql, projectId: string, revisionId: string): Promise<ActivityRow[]> {
    const rows = await sql`
      SELECT a.ext_id, a.code, a.name, a.wbs_ext_id, a.type, a.original_duration_h, a.remaining_duration_h, a.total_float_h, a.free_float_h,
             a.src_total_float_h, a.is_critical, a.constraint_type, a.cost, c.hours_per_day,
             to_char(a.planned_start, 'YYYY-MM-DD HH24:MI') AS planned_start, to_char(a.planned_finish, 'YYYY-MM-DD HH24:MI') AS planned_finish,
             to_char(a.early_start, 'YYYY-MM-DD HH24:MI') AS early_start, to_char(a.early_finish, 'YYYY-MM-DD HH24:MI') AS early_finish,
             COALESCE(to_char(s.actual_start, 'YYYY-MM-DD'), to_char(a.actual_start, 'YYYY-MM-DD HH24:MI')) AS actual_start,
             COALESCE(to_char(p.actual_finish, 'YYYY-MM-DD'), to_char(a.actual_finish, 'YYYY-MM-DD HH24:MI')) AS actual_finish,
             COALESCE(p.pct, a.pct) AS pct
      FROM nexus_activities a
      JOIN nexus_schedule_revisions r ON r.id = a.revision_id
      LEFT JOIN nexus_calendars c ON c.revision_id = a.revision_id AND c.ext_id = a.calendar_ext_id
      LEFT JOIN LATERAL (
        SELECT pct, actual_finish FROM nexus_progress_updates p
        WHERE p.project_id = r.project_id AND p.activity_code = a.code AND p.as_of >= COALESCE(r.data_date, r.created_at)::date
        ORDER BY p.as_of DESC, p.created_at DESC LIMIT 1
      ) p ON true
      LEFT JOIN LATERAL (
        SELECT actual_start FROM nexus_progress_updates p
        WHERE p.project_id = r.project_id AND p.activity_code = a.code AND p.as_of >= COALESCE(r.data_date, r.created_at)::date AND p.actual_start IS NOT NULL
        ORDER BY p.as_of DESC, p.created_at DESC LIMIT 1
      ) s ON true
      WHERE a.revision_id = ${revisionId} AND r.project_id = ${projectId}
      ORDER BY a.early_start NULLS LAST, a.code`;
    return rows as unknown as ActivityRow[];
  }

  /** The date actuals are known to: the file's data date, or a later progress update entered against it. */
  private async statusDate(sql: TransactionSql, projectId: string, revision: NexusScheduleRevision): Promise<string> {
    const [row] = await sql<{ at: string | null }[]>`
      SELECT to_char(MAX(as_of), 'YYYY-MM-DD') AS at FROM nexus_progress_updates WHERE project_id = ${projectId}`;
    const dataDate = revision.dataDate?.slice(0, 10) ?? today();
    return row.at && row.at > dataDate ? row.at : dataDate;
  }

  private async linkCounts(sql: TransactionSql, projectId: string): Promise<Map<string, number>> {
    const rows = await sql<{ activityCode: string; n: number }[]>`
      SELECT activity_code, COUNT(*)::int AS n FROM nexus_activity_links WHERE project_id = ${projectId} AND removed_at IS NULL GROUP BY activity_code`;
    return new Map(rows.map((r) => [r.activityCode, r.n]));
  }

  async getSchedule(companyId: string, projectId: string, revisionId: string): Promise<NexusSchedule> {
    return this.db.withTenant(companyId, async (sql) => {
      const revisions = await this.revisions(sql, projectId);
      const revision = revisions.find((r) => r.id === revisionId);
      if (!revision) throw new NotFoundException('Schedule revision not found.');
      const baseline = this.baselineOf(revisions);
      const rows = await this.activities(sql, projectId, revisionId);
      const base = new Map((baseline ? await this.activities(sql, projectId, baseline.id) : []).map((a) => [a.code, a]));
      const links = await this.linkCounts(sql, projectId);
      const wbs = await sql`SELECT ext_id, parent_ext_id, code, name FROM nexus_wbs WHERE revision_id = ${revisionId} ORDER BY seq, code`;
      const rels = await sql<{ predExtId: string; succExtId: string; type: 'FS' | 'SS' | 'FF' | 'SF'; lagH: string }[]>`
        SELECT pred_ext_id, succ_ext_id, type, lag_h FROM nexus_relationships WHERE revision_id = ${revisionId}`;
      const hpd = (a: ActivityRow) => Number(a.hoursPerDay) || 8;
      const byExt = new Map(rows.map((a) => [a.extId, a]));
      const codes = new Set(rows.map((a) => a.code));

      const activities: NexusActivity[] = rows.map((a) => {
        const total = days(a.totalFloatH, hpd(a));
        const b = base.get(a.code);
        return {
          extId: a.extId, code: a.code, name: a.name, wbsExtId: a.wbsExtId, type: a.type,
          originalDurationD: days(a.originalDurationH, hpd(a))!, remainingDurationD: days(a.remainingDurationH, hpd(a))!,
          plannedStart: a.plannedStart, plannedFinish: a.plannedFinish, actualStart: a.actualStart, actualFinish: a.actualFinish,
          earlyStart: a.earlyStart, earlyFinish: a.earlyFinish,
          totalFloatD: total, freeFloatD: days(a.freeFloatH, hpd(a)), importedTotalFloatD: days(a.srcTotalFloatH, hpd(a)),
          isCritical: a.isCritical, isNearCritical: !a.actualFinish && total !== null && total > 0 && total <= NEAR_CRITICAL_DAYS,
          pct: Number(a.pct), baselineStart: b?.plannedStart ?? b?.earlyStart ?? null, baselineFinish: b?.plannedFinish ?? b?.earlyFinish ?? null,
          linkedElements: links.get(a.code) ?? 0,
        };
      });
      return {
        revision,
        wbs: wbs as unknown as NexusSchedule['wbs'],
        activities,
        relationships: rels.map((r) => ({ predExtId: r.predExtId, succExtId: r.succExtId, type: r.type, lagD: days(r.lagH, byExt.has(r.predExtId) ? hpd(byExt.get(r.predExtId)!) : 8)! })),
        health: scheduleHealth({
          dataDate: revision.dataDate && await this.statusDate(sql, projectId, revision),
          relationships: rels.map((r) => ({ predExtId: r.predExtId, succExtId: r.succExtId, type: r.type, lagH: Number(r.lagH) })),
          activities: rows.map((a) => ({
            extId: a.extId, code: a.code, type: a.type, originalDurationH: Number(a.originalDurationH), actualStart: a.actualStart, actualFinish: a.actualFinish,
            constraintType: a.constraintType as never, totalFloatH: a.totalFloatH === null ? null : Number(a.totalFloatH), hoursPerDay: hpd(a),
          })),
        }),
        criticalDifferences: rows.filter((a) => !a.actualFinish && a.srcTotalFloatH !== null && a.totalFloatH !== null && (Number(a.srcTotalFloatH) <= 0) !== a.isCritical).map((a) => a.code),
        orphanedLinkCodes: [...links.keys()].filter((c) => !codes.has(c)),
      };
    });
  }

  async compare(companyId: string, projectId: string, fromId: string, toId: string) {
    return this.db.withTenant(companyId, async (sql) => {
      const load = async (id: string): Promise<ComparableActivity[]> => {
        const rows = await this.activities(sql, projectId, id);
        if (!rows.length) throw new NotFoundException('Schedule revision not found.');
        const codes = new Map(rows.map((a) => [a.extId, a.code]));
        const rels = await sql<{ predExtId: string; succExtId: string; type: string; lagH: string }[]>`
          SELECT pred_ext_id, succ_ext_id, type, lag_h FROM nexus_relationships WHERE revision_id = ${id}`;
        const preds = new Map<string, string[]>();
        for (const r of rels) (preds.get(r.succExtId) ?? preds.set(r.succExtId, []).get(r.succExtId)!).push(`${codes.get(r.predExtId)} ${r.type} ${Number(r.lagH)}`);
        return rows.map((a) => ({ code: a.code, name: a.name, originalDurationH: Number(a.originalDurationH), earlyStart: a.earlyStart, earlyFinish: a.earlyFinish, predecessors: preds.get(a.extId) ?? [] }));
      };
      return compareRevisions(await load(fromId), await load(toId));
    });
  }

  async addProgress(companyId: string, projectId: string, userId: string, dto: { activityCode: string; asOf: string; pct: number; actualStart?: string; actualFinish?: string; note?: string }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    if (dto.actualFinish && (dto.pct < 100 || (dto.actualStart && dto.actualFinish < dto.actualStart))) {
      throw new BadRequestException('A finished activity must be 100% complete and finish on or after its start.');
    }
    // One day of slack for time zones ahead of UTC.
    const latestAllowed = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    if (dto.asOf > latestAllowed) throw new BadRequestException('Progress cannot be dated in the future.');
    if ((dto.actualStart && dto.actualStart > dto.asOf) || (dto.actualFinish && dto.actualFinish > dto.asOf)) {
      throw new BadRequestException('Actual dates cannot be after the "as of" date.');
    }
    return this.db.withTenant(companyId, async (sql) => {
      const [latest] = await this.revisions(sql, projectId);
      const dataDate = latest?.dataDate?.slice(0, 10);
      if (dataDate && dto.asOf < dataDate) {
        throw new BadRequestException(`The latest schedule already has progress up to its status date, ${dataDate}. Date the update on or after it.`);
      }
      const [known] = await sql`
        SELECT 1 FROM nexus_activities a JOIN nexus_schedule_revisions r ON r.id = a.revision_id
        WHERE r.project_id = ${projectId} AND a.code = ${dto.activityCode} LIMIT 1`;
      if (!known) throw new BadRequestException(`No activity "${dto.activityCode}" in this project's schedules.`);
      const [row] = await sql`
        INSERT INTO nexus_progress_updates (company_id, project_id, activity_code, as_of, pct, actual_start, actual_finish, note, created_by)
        VALUES (${companyId}, ${projectId}, ${dto.activityCode}, ${dto.asOf}, ${dto.pct}, ${dto.actualStart ?? null}, ${dto.actualFinish ?? null}, ${dto.note ?? null}, ${userId})
        RETURNING id`;
      return { id: row.id as string };
    });
  }

  private progressList(rows: ActivityRow[]): ProgressActivity[] {
    const real = rows.filter((a) => a.type === 'task');
    // Cost-loaded schedules are weighted by budget, otherwise by duration.
    const costed = real.some((a) => Number(a.cost) > 0);
    return real.map((a) => ({
      code: a.code, weight: costed ? Number(a.cost) : Number(a.originalDurationH), pct: Number(a.pct),
      plannedStart: a.plannedStart ?? a.earlyStart, plannedFinish: a.plannedFinish ?? a.earlyFinish,
    }));
  }

  async overview(companyId: string, projectId: string): Promise<NexusOverview> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const [project] = await sql`
        SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(expected_end_date, 'YYYY-MM-DD') AS expected_end_date FROM projects WHERE id = ${projectId}`;
      const [model] = await sql`SELECT MAX(created_at) AS at FROM bim_models WHERE project_id = ${projectId}`;
      const revisions = await this.revisions(sql, projectId);
      const latest = revisions[0] ?? null;
      const baseline = this.baselineOf(revisions);
      const out: NexusOverview = {
        contractStart: project.startDate, contractFinish: project.expectedEndDate, latest, baseline,
        plannedPercent: null, actualPercent: null, finishVarianceDays: null, criticalCount: 0,
        delayed: [], milestones: [], curve: [], actuals: [], latestModelAt: model.at,
      };
      if (!latest) return out;

      const rows = await this.activities(sql, projectId, latest.id);
      const baseRows = baseline ? await this.activities(sql, projectId, baseline.id) : [];
      // Without an approved baseline, planned figures come from the latest revision's own planned dates.
      const planned = this.progressList(baseRows.length ? baseRows : rows);
      const asOf = await this.statusDate(sql, projectId, latest);
      const links = await this.linkCounts(sql, projectId);
      const baseFinish = new Map((baseRows.length ? baseRows : rows).map((a) => [a.code, a.plannedFinish ?? a.earlyFinish]));

      out.plannedPercent = plannedPercent(planned, asOf);
      out.actualPercent = actualPercent(this.progressList(rows));
      out.curve = plannedCurve(planned);
      if (baseline?.projectFinish && latest.projectFinish) out.finishVarianceDays = dayDiff(baseline.projectFinish, latest.projectFinish);
      out.criticalCount = rows.filter((a) => a.isCritical).length;
      out.delayed = rows
        .filter((a) => !a.actualFinish && a.type !== 'loe' && a.type !== 'wbs_summary')
        .map((a) => {
          const due = baseFinish.get(a.code) ?? a.plannedFinish ?? a.earlyFinish;
          return { code: a.code, name: a.name, daysLate: due ? dayDiff(due, a.earlyFinish && a.earlyFinish > asOf ? a.earlyFinish : asOf) : 0, linkedElements: links.get(a.code) ?? 0 };
        })
        .filter((a) => a.daysLate > 0)
        .sort((a, b) => b.daysLate - a.daysLate)
        .slice(0, 50);
      out.milestones = rows.filter((a) => a.type.endsWith('milestone'))
        .map((a) => ({ code: a.code, name: a.name, date: a.actualFinish ?? a.actualStart ?? a.earlyFinish, done: !!(a.actualFinish ?? a.actualStart) }))
        .slice(0, 30);
      // One actual point per imported revision, at its status date.
      for (const r of [...revisions].reverse()) {
        if (!r.dataDate) continue;
        out.actuals.push({ date: r.id === latest.id ? asOf : r.dataDate.slice(0, 10), revisionNo: r.revisionNo, actual: actualPercent(this.progressList(r.id === latest.id ? rows : await this.activities(sql, projectId, r.id))) });
      }
      return out;
    });
  }

  /** Activities of the latest revision with the elements linked to them in one model series (4D). */
  async simulation(companyId: string, projectId: string, seriesId: string): Promise<NexusSimulation> {
    return this.db.withTenant(companyId, async (sql) => {
      const [latest] = await this.revisions(sql, projectId);
      if (!latest) return { dataDate: null, activities: [] };
      const links = await sql<{ activityCode: string; guids: string[] }[]>`
        SELECT activity_code, array_agg(ifc_guid) AS guids FROM nexus_activity_links
        WHERE project_id = ${projectId} AND series_id = ${seriesId} AND removed_at IS NULL GROUP BY activity_code`;
      const guids = new Map(links.map((l) => [l.activityCode, l.guids]));
      const rows = await this.activities(sql, projectId, latest.id);
      return {
        dataDate: await this.statusDate(sql, projectId, latest),
        activities: rows.filter((a) => guids.has(a.code)).map((a) => ({
          code: a.code, name: a.name,
          plannedStart: a.plannedStart ?? a.earlyStart, plannedFinish: a.plannedFinish ?? a.earlyFinish,
          actualStart: a.actualStart, actualFinish: a.actualFinish, pct: Number(a.pct), guids: guids.get(a.code)!,
        })),
      };
    });
  }
}
