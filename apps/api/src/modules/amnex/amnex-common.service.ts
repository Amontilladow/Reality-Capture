import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import {
  amnexAccess, DEFAULT_RISK_MATRIX, HSE_LEAD_ROLES, isOutsideParty,
  type AmnexAccess, type AmnexCapability, type AmnexEntity, type AmnexEvent, type AuthenticatedUser, type RiskMatrix,
} from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { errorMessage } from '../../common/exceptions/error-message';
import { NotificationsService, type CreateNotificationInput } from '../notifications/notifications.service';

/** One request: who is asking, about which project, and what they may do there. */
export interface Ctx {
  companyId: string;
  projectId: string;
  userId: string;
  userName: string;
  companyRole: AuthenticatedUser['companyRole'];
  access: AmnexAccess;
}

export const TABLES = { hazard: 'amnex_hazards', assessment: 'amnex_assessments', inspection: 'amnex_inspections', incident: 'amnex_incidents', action: 'amnex_actions' } as const;
const PREFIX = { hazard: 'HAZ', inspection: 'INS', incident: 'INC', action: 'CA' } as const;

export const reference = (prefix: keyof typeof PREFIX | string, seq: number): string =>
  `${PREFIX[prefix as keyof typeof PREFIX] ?? prefix.toUpperCase()}-${String(seq).padStart(4, '0')}`;

export function need(ctx: Ctx, capability: AmnexCapability): void {
  if (!ctx.access[capability]) {
    throw new ForbiddenException({ code: 'AMNEX_NOT_PERMITTED', message: 'Your role on this project does not allow this.' });
  }
}

/** Nobody signs off their own work; a super admin may. */
export function assertSecondPerson(doneBy: string | null, ctx: Ctx): void {
  if (doneBy === ctx.userId && ctx.companyRole !== 'super_admin') throw new BadRequestException('Someone else must check this: you did it.');
}

export function assertStatus(current: string, allowed: readonly string[], action: string): void {
  if (!allowed.includes(current)) throw new BadRequestException(`A record that is ${current.replace(/_/g, ' ')} cannot be ${action}.`);
}

@Injectable()
export class AmnexCommonService {
  private readonly logger = new Logger(AmnexCommonService.name);

  constructor(
    readonly db: DatabaseService,
    private readonly projects: ProjectAccessService,
    private readonly notifications: NotificationsService,
  ) {}

  async context(user: AuthenticatedUser, projectId: string): Promise<Ctx> {
    await assertProjectInCompany(this.db, user.companyId, projectId);
    const [row] = await this.db.withTenant(user.companyId, (sql) => sql<{ role: string | null; manages: boolean }[]>`
      SELECT
        (SELECT role::text FROM project_members WHERE project_id = ${projectId} AND user_id = ${user.id}) AS role,
        EXISTS (SELECT 1 FROM project_permission_grants WHERE project_id = ${projectId} AND user_id = ${user.id}
                AND permission = 'manage_project_records') AS manages
    `);
    const ctx: Ctx = {
      companyId: user.companyId, projectId, userId: user.id, userName: `${user.firstName} ${user.lastName}`.trim(), companyRole: user.companyRole,
      access: amnexAccess({ companyRole: user.companyRole, projectRole: row?.role, managesRecords: row?.manages }),
    };
    need(ctx, 'view');
    return ctx;
  }

  run<T>(ctx: Ctx, fn: (sql: TransactionSql) => Promise<T>): Promise<T> {
    return this.db.withTenant(ctx.companyId, fn);
  }

  /** The next number for a project's register; the lock is held until the insert commits. */
  async nextSeq(sql: TransactionSql, entity: AmnexEntity, projectId: string): Promise<number> {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`amnex:${entity}:${projectId}`}, 0))`;
    const [row] = await sql<{ next: number }[]>`SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM ${sql(TABLES[entity])} WHERE project_id = ${projectId}`;
    return Number(row.next);
  }

  /** The record a resent request already created, if any. Call after nextSeq(), whose lock serialises resends. */
  async existingRequest(sql: TransactionSql, entity: AmnexEntity, projectId: string, requestId: string | undefined): Promise<string | null> {
    if (!requestId) return null;
    const [row] = await sql<{ id: string }[]>`SELECT id FROM ${sql(TABLES[entity])} WHERE project_id = ${projectId} AND client_request_id = ${requestId}`;
    return row?.id ?? null;
  }

  async lock<T extends object>(sql: TransactionSql, ctx: Ctx, entity: AmnexEntity, id: string): Promise<T> {
    const [row] = await sql`SELECT * FROM ${sql(TABLES[entity])} WHERE id = ${id} AND project_id = ${ctx.projectId} FOR UPDATE`;
    if (!row) throw new NotFoundException('Record not found.');
    return row as unknown as T;
  }

  async event(sql: TransactionSql, ctx: Ctx, entity: AmnexEntity, id: string, action: string, from: string | null = null, to: string | null = null, note: string | null = null): Promise<void> {
    await sql`INSERT INTO amnex_events (company_id, project_id, entity_type, entity_id, action, from_status, to_status, note, user_id)
      VALUES (${ctx.companyId}, ${ctx.projectId}, ${entity}, ${id}, ${action}, ${from}, ${to}, ${note}, ${ctx.userId})`;
  }

  history(ctx: Ctx, entity: AmnexEntity, id: string): Promise<AmnexEvent[]> {
    return this.run(ctx, (sql) => sql<AmnexEvent[]>`
      SELECT e.id, e.action, e.from_status, e.to_status, e.note, e.created_at, u.first_name || ' ' || u.last_name AS user_name
      FROM amnex_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.entity_type = ${entity} AND e.entity_id = ${id} AND e.project_id = ${ctx.projectId}
      ORDER BY e.created_at, e.id`);
  }

  /** Location and contractor must belong to this project; people must be main contractor staff who can open it. */
  async checkRefs(ctx: Ctx, refs: { locationId?: string | null; contractorId?: string | null; people?: (string | null | undefined)[] }): Promise<void> {
    if (refs.locationId) {
      const [row] = await this.run(ctx, (sql) => sql`
        SELECT 1 FROM locations l JOIN levels lv ON lv.id = l.level_id JOIN buildings b ON b.id = lv.building_id
        WHERE l.id = ${refs.locationId!} AND b.project_id = ${ctx.projectId}`);
      if (!row) throw new BadRequestException('That location is not on this project.');
    }
    if (refs.contractorId) {
      const [row] = await this.run(ctx, (sql) => sql`SELECT 1 FROM project_contractors WHERE id = ${refs.contractorId!} AND project_id = ${ctx.projectId}`);
      if (!row) throw new BadRequestException('That contractor is not on this project.');
    }
    for (const id of new Set((refs.people ?? []).filter((p): p is string => !!p))) {
      const [user] = await this.run(ctx, (sql) => sql<{ companyRole: AuthenticatedUser['companyRole'] }[]>`SELECT company_role FROM users WHERE id = ${id}`);
      if (!user || isOutsideParty(user.companyRole) || !(await this.projects.isAssignableUser(ctx.companyId, ctx.projectId, id))) {
        throw new BadRequestException('That person cannot be given work on this project.');
      }
    }
  }

  async matrix(ctx: Pick<Ctx, 'companyId' | 'projectId'>): Promise<RiskMatrix> {
    const [row] = await this.db.withTenant(ctx.companyId, (sql) => sql<{ matrix: RiskMatrix }[]>`SELECT matrix FROM amnex_settings WHERE project_id = ${ctx.projectId}`);
    return row?.matrix ?? DEFAULT_RISK_MATRIX;
  }

  /** The HSE leads and project lead of a project; the super admins when it has none. */
  async leads(companyId: string, projectId: string): Promise<string[]> {
    const rows = await this.db.withTenant(companyId, (sql) => sql<{ id: string; lead: boolean }[]>`
      SELECT u.id,
             (u.company_role::text = ANY(${[...HSE_LEAD_ROLES]}::text[]) AND (pm.id IS NOT NULL OR g.user_id IS NOT NULL))
             OR pm.role::text = 'project_lead' AS lead
      FROM users u
      LEFT JOIN project_members pm ON pm.user_id = u.id AND pm.project_id = ${projectId}
      LEFT JOIN (SELECT DISTINCT user_id FROM project_permission_grants WHERE project_id = ${projectId}) g ON g.user_id = u.id
      WHERE u.is_active AND u.invitation_token IS NULL
        AND (u.company_role::text = 'super_admin' OR u.company_role::text = ANY(${[...HSE_LEAD_ROLES]}::text[]) OR pm.role::text = 'project_lead')`);
    const leads = rows.filter((r) => r.lead).map((r) => r.id);
    return leads.length ? leads : rows.map((r) => r.id);
  }

  /** Tells people after the record is saved. A failed notice never undoes the save. */
  async notify(companyId: string, userIds: (string | null | undefined)[], except: string | null, input: Omit<CreateNotificationInput, 'userId'>): Promise<void> {
    for (const userId of new Set(userIds.filter((u): u is string => !!u && u !== except))) {
      try {
        await this.notifications.create(companyId, { ...input, userId });
      } catch (error) {
        this.logger.warn(`AMNEX notification to ${userId} failed: ${errorMessage(error)}`);
      }
    }
  }
}
