import { BadRequestException, Injectable } from '@nestjs/common';
import { amnexAccess, DEFAULT_RISK_MATRIX, isOutsideParty, type AmnexDashboard, type AmnexManHours, type AmnexOptions, type AmnexProjectSummary, type AuthenticatedUser, type RiskMatrix } from '@engineeringos/types';
import { asJson } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { AmnexCommonService, need, type Ctx } from './amnex-common.service';
import { addMonths, buildDashboard, currentBand, type DashAction, type DashHazard, type DashHours, type DashIncident, type DashInspection } from './dashboard-maths';
import type { DashboardQueryDto, ManHoursDto, MatrixDto } from './dto/amnex.dto';

const MAX_MONTHS = 36;

@Injectable()
export class AmnexSetupService {
  constructor(private readonly common: AmnexCommonService, private readonly projects: ProjectAccessService) {}

  private contractors(ctx: Ctx) {
    return this.common.run(ctx, (sql) => sql<{ id: string; name: string }[]>`
      SELECT id, name FROM project_contractors WHERE project_id = ${ctx.projectId} ORDER BY name`);
  }

  async options(ctx: Ctx): Promise<AmnexOptions> {
    const [matrix, contractors, locations, people] = await Promise.all([
      this.common.matrix(ctx),
      this.contractors(ctx),
      this.common.run(ctx, (sql) => sql<AmnexOptions['locations']>`
        SELECT l.id, concat_ws(' · ', b.name, lv.name, l.name) AS label, b.id AS building_id, lv.id AS level_id
        FROM locations l JOIN levels lv ON lv.id = l.level_id JOIN buildings b ON b.id = lv.building_id
        WHERE b.project_id = ${ctx.projectId} ORDER BY label LIMIT 2000`),
      this.common.run(ctx, (sql) => sql<{ id: string; name: string; companyRole: AuthenticatedUser['companyRole'] }[]>`
        SELECT u.id, u.first_name || ' ' || u.last_name AS name, u.company_role FROM users u
        WHERE u.is_active AND u.invitation_token IS NULL AND (
          u.company_role::text = 'super_admin'
          OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.user_id = u.id AND pm.project_id = ${ctx.projectId})
          OR EXISTS (SELECT 1 FROM project_permission_grants g WHERE g.user_id = u.id AND g.project_id = ${ctx.projectId}))
        ORDER BY name`),
    ]);
    return {
      access: ctx.access, matrix, contractors, locations,
      people: people.filter((p) => !isOutsideParty(p.companyRole)).map(({ id, name }) => ({ id, name })),
    };
  }

  async saveMatrix(ctx: Ctx, dto: MatrixDto): Promise<RiskMatrix> {
    need(ctx, 'manage');
    if (dto.likelihood.length !== 5 || dto.severity.length !== 5) throw new BadRequestException('Give five likelihood and five severity names.');
    if (!(dto.medium < dto.high && dto.high < dto.critical)) throw new BadRequestException('Medium must start below High, and High below Critical.');
    const matrix: RiskMatrix = { likelihood: dto.likelihood, severity: dto.severity, medium: dto.medium, high: dto.high, critical: dto.critical };
    await this.common.run(ctx, (sql) => sql`
      INSERT INTO amnex_settings (project_id, company_id, matrix, updated_by) VALUES (${ctx.projectId}, ${ctx.companyId}, ${sql.json(asJson(matrix))}, ${ctx.userId})
      ON CONFLICT (project_id) DO UPDATE SET matrix = EXCLUDED.matrix, updated_by = EXCLUDED.updated_by, updated_at = NOW()`);
    return matrix;
  }

  async manHours(ctx: Ctx): Promise<AmnexManHours[]> {
    const rows = await this.common.run(ctx, (sql) => sql<(Omit<AmnexManHours, 'hours'> & { hours: string })[]>`
      SELECT to_char(m.month, 'YYYY-MM') AS month, m.contractor_id, c.name AS contractor_name, m.hours
      FROM amnex_man_hours m LEFT JOIN project_contractors c ON c.id = m.contractor_id
      WHERE m.project_id = ${ctx.projectId} ORDER BY m.month DESC, c.name NULLS FIRST`);
    return rows.map((r) => ({ ...r, hours: Number(r.hours) }));
  }

  async saveManHours(ctx: Ctx, dto: ManHoursDto): Promise<AmnexManHours[]> {
    need(ctx, 'manage');
    await this.common.checkRefs(ctx, { contractorId: dto.contractorId });
    const month = `${dto.month}-01`;
    const contractor = dto.contractorId ?? null;
    await this.common.run(ctx, async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`amnex:hours:${ctx.projectId}`}, 0))`;
      await sql`DELETE FROM amnex_man_hours WHERE project_id = ${ctx.projectId} AND month = ${month}::date AND contractor_id IS NOT DISTINCT FROM ${contractor}::uuid`;
      if (dto.hours > 0) {
        await sql`INSERT INTO amnex_man_hours (company_id, project_id, month, contractor_id, hours, updated_by)
          VALUES (${ctx.companyId}, ${ctx.projectId}, ${month}::date, ${contractor}, ${dto.hours}, ${ctx.userId})`;
      }
    });
    return this.manHours(ctx);
  }

  async dashboard(ctx: Ctx, query: DashboardQueryDto): Promise<AmnexDashboard> {
    const to = query.to ?? new Date().toISOString().slice(0, 7);
    const from = query.from ?? addMonths(to, -11);
    if (from > to) throw new BadRequestException('The period ends before it starts.');
    if (addMonths(from, MAX_MONTHS) <= to) throw new BadRequestException(`Choose a period of at most ${MAX_MONTHS} months.`);
    const { contractorId, buildingId, levelId, locationId } = query;
    const area = query.area?.trim() ? `%${query.area.trim().replace(/[\\%_]/g, '\\$&')}%` : null;
    const placeFiltered = !!(buildingId || levelId || locationId || area);

    const data = await this.common.run(ctx, async (sql) => {
      // One rule for "where", applied to whichever record carries the location and area.
      const place = (locationColumn: string, areaColumn: string) => sql`
        ${locationId ? sql`AND ${sql(locationColumn)} = ${locationId}` : sql``}
        ${levelId ? sql`AND ${sql(locationColumn)} IN (SELECT id FROM locations WHERE level_id = ${levelId})` : sql``}
        ${buildingId ? sql`AND ${sql(locationColumn)} IN (SELECT l.id FROM locations l JOIN levels lv ON lv.id = l.level_id WHERE lv.building_id = ${buildingId})` : sql``}
        ${area ? sql`AND ${sql(areaColumn)} ILIKE ${area}` : sql``}`;
      const who = (column: string) => (contractorId ? sql`AND ${sql(column)} = ${contractorId}` : sql``);

      const incidents = await sql<DashIncident[]>`
        SELECT type, severity, lost_days, to_char(occurred_at, 'YYYY-MM-DD') AS date, to_char(occurred_at, 'YYYY-MM') AS month, contractor_id FROM amnex_incidents t
        WHERE t.project_id = ${ctx.projectId} ${who('t.contractor_id')} ${place('t.location_id', 't.area')}`;
      const hazards = await sql<DashHazard[]>`
        SELECT kind, status, likelihood, severity, residual_likelihood, residual_severity, to_char(created_at, 'YYYY-MM') AS month, contractor_id
        FROM amnex_hazards t WHERE t.project_id = ${ctx.projectId} ${who('t.contractor_id')} ${place('t.location_id', 't.area')}`;
      const inspections = await sql<DashInspection[]>`
        SELECT status, pass_count, fail_count, to_char(created_at, 'YYYY-MM') AS month, contractor_id FROM amnex_inspections t
        WHERE t.project_id = ${ctx.projectId} ${who('t.contractor_id')} ${place('t.location_id', 't.area')}`;
      // An action is where the record it came from is.
      const actions = await sql<DashAction[]>`
        SELECT t.status, t.priority, t.contractor_id,
               (COALESCE(t.closed_at, NOW())::date - t.created_at::date) AS age_days,
               COALESCE(t.status <> 'closed' AND t.due_date < CURRENT_DATE, false) AS overdue,
               to_char(t.closed_at, 'YYYY-MM') AS closed_month,
               (t.due_date IS NULL OR t.closed_at::date <= t.due_date) AS closed_on_time
        FROM amnex_actions t
        LEFT JOIN LATERAL (
          SELECT location_id, area FROM amnex_hazards WHERE id = t.source_id
          UNION ALL SELECT location_id, area FROM amnex_incidents WHERE id = t.source_id
          UNION ALL SELECT location_id, area FROM amnex_inspections WHERE id = t.source_id
          UNION ALL SELECT location_id, NULL FROM amnex_assessments WHERE id = t.source_id
        ) src ON true
        WHERE t.project_id = ${ctx.projectId} ${who('t.contractor_id')} ${place('src.location_id', 'src.area')}`;
      const hours = await sql<(Omit<DashHours, 'hours'> & { hours: string })[]>`
        SELECT to_char(month, 'YYYY-MM') AS month, contractor_id, hours FROM amnex_man_hours WHERE project_id = ${ctx.projectId}`;
      return { incidents: [...incidents], hazards: [...hazards], inspections: [...inspections], actions: [...actions], hours: hours.map((h) => ({ ...h, hours: Number(h.hours) })) };
    });

    const [matrix, contractors] = await Promise.all([this.common.matrix(ctx), this.contractors(ctx)]);
    return buildDashboard({ from, to, matrix, contractorId, placeFiltered, contractors, ...data });
  }

  /** The counts on the project cards, for the projects this person may open in AMNEX. */
  async projectSummaries(user: AuthenticatedUser): Promise<AmnexProjectSummary[]> {
    const ids = await this.projects.accessibleProjectIds(user.companyId, user.id, user.companyRole);
    if (ids && !ids.length) return [];
    return this.common.db.withTenant(user.companyId, async (sql) => {
      const only = (column: string) => (ids ? sql`AND ${sql(column)} = ANY(${ids}::uuid[])` : sql``);
      const projects = await sql<{ id: string; role: string | null; matrix: RiskMatrix | null }[]>`
        SELECT p.id, pm.role::text AS role, s.matrix FROM projects p
        LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ${user.id}
        LEFT JOIN amnex_settings s ON s.project_id = p.id
        WHERE p.company_id = ${user.companyId} ${only('p.id')}`;
      const incidents = await sql<{ projectId: string; n: number }[]>`
        SELECT project_id, COUNT(*) AS n FROM amnex_incidents WHERE status <> 'closed' ${only('project_id')} GROUP BY project_id`;
      const actions = await sql<{ projectId: string; n: number; overdue: number }[]>`
        SELECT project_id, COUNT(*) AS n, COUNT(*) FILTER (WHERE due_date < CURRENT_DATE) AS overdue
        FROM amnex_actions WHERE status <> 'closed' ${only('project_id')} GROUP BY project_id`;
      const hazards = await sql<(DashHazard & { projectId: string })[]>`
        SELECT project_id, status, likelihood, severity, residual_likelihood, residual_severity FROM amnex_hazards WHERE status <> 'closed' ${only('project_id')}`;

      return projects
        .filter((p) => amnexAccess({ companyRole: user.companyRole, projectRole: p.role }).view)
        .map((p) => ({
          projectId: p.id,
          openIncidents: Number(incidents.find((r) => r.projectId === p.id)?.n ?? 0),
          highRiskObservations: hazards.filter((h) => h.projectId === p.id && ['high', 'critical'].includes(currentBand(h, p.matrix ?? DEFAULT_RISK_MATRIX))).length,
          openActions: Number(actions.find((r) => r.projectId === p.id)?.n ?? 0),
          overdueActions: Number(actions.find((r) => r.projectId === p.id)?.overdue ?? 0),
        }));
    });
  }
}
