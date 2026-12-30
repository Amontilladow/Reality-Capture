import { buildRequestPdf } from './request-pdf';
import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import { asJson, DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import {
  ALL_ROLE_KEYS, buildSteps, canActOnStep, COMPANY_ROLES, DEFAULT_TYPES, ROLES_BY_COMPANY_ROLE, FIELD_TYPES, isIsoDate, RequestValidationError, TEAMS,
  validateGenericData, validateItData, validateLeaveData, type ChainEntry, type FieldDef,
} from './request-rules';
import { errorMessage } from '../../common/exceptions/error-message';
import { isAtLeast } from '../workforce/workforce-role.util';
import type {
  Actor, AuthenticatedUser, EmployeeProfile, InboxRequestListItem, MyRequestListItem, RequestChainAction, RequestData, RequestDetail,
  RequestKind, RequestProjectDirector, RequestRoleHolder, RequestRoleHolders, RequestStatus, RequestStepRecord, RequestStepStatus, RequestType,
  RequestEvent,
} from '@engineeringos/types';
import type { CreateRequestDto, ProfileDto } from './dto/requests.dto';

// The shared Actor plus the name and email this module puts on requests it creates.
type RequestActor = Actor & Partial<Pick<AuthenticatedUser, 'firstName' | 'lastName'>> & { email: string };

// Row shapes of the queries below (postgres.js camelCases the columns; timestamps arrive as Date).
/** What createType/updateType RETURN. */
type RequestTypeWritten = Pick<RequestType, 'id' | 'slug' | 'name' | 'kind' | 'fields' | 'chain' | 'isActive'>;
/** The request type columns submit and edit validate data against. */
type RequestTypeRules = Pick<RequestType, 'kind' | 'fields'>;
type StepRow = { id: string; seq: number; roleKey: string; action: RequestChainAction; userId: string | null };
type RequestDetailRow = Omit<RequestDetail<Date>, 'steps' | 'events' | 'canAct' | 'canEditHr' | 'canEdit'>;
type StorageKeyRow = { storageKey: string };
type UserIdRow = { userId: string };
/** Who to tell once a step is activated (`action`) or the request has ended (`finished`). */
type StepNotice = { userIds: string[]; kind: 'action' | 'finished' };

const MAX_SIGNATURE_BYTES = 70 * 1024; // keeps the JSON body under the server's default 100 KB request limit
// Company administrators and above, by the same COMPANY_ROLE_WEIGHT rule RolesGuard uses (super_admin, company_admin).
const isAdmin = (u: RequestActor) => isAtLeast(u.companyRole, 'company_admin');

/** The roles named under Requests > Settings plus those that come with the person's company role. */
const withImplied = (named: string[], companyRole: string): Set<string> =>
  new Set([...named, ...Object.keys(ROLES_BY_COMPANY_ROLE).filter((k) => ROLES_BY_COMPANY_ROLE[k].includes(companyRole))]);

/** The IT form is filled in by the requester, so what they typed is what prints. */
const typedDetails = (data: RequestData) => (data.employeeNo
  ? { employeeNo: data.employeeNo, email: data.email, designation: data.designation ?? data.employee?.designation ?? null, mobile: data.mobile ?? data.employee?.mobile ?? null }
  : {});

// Company requests: leave, IT service and any future type. Every query runs under the caller's company
// (withTenant + RLS). Who may act is decided here from the request's own steps, never from the client.
@Injectable()
export class RequestsService {
  private readonly logger = new Logger(RequestsService.name);

  constructor(private readonly db: DatabaseService, private readonly notifications: NotificationsService, private readonly storage: StorageService) {}

  // ── Catalogue ────────────────────────────────────────────────────────────

  /** Seeds the default request types for a company that has none yet; once it has any, this is one SELECT and no write. */
  private async ensureDefaults(sql: TransactionSql, companyId: string) {
    const [existing] = await sql<{ seeded: boolean }[]>`SELECT EXISTS (SELECT 1 FROM request_types WHERE company_id = ${companyId}) AS seeded`;
    if (existing?.seeded) return;
    for (const t of DEFAULT_TYPES) {
      await sql`
        INSERT INTO request_types (company_id, slug, name, kind, form_code, brand, chain, sort_order)
        VALUES (${companyId}, ${t.slug}, ${t.name}, ${t.kind}, ${t.formCode}, ${t.brand}, ${sql.json(t.chain)}, ${t.sortOrder})
        ON CONFLICT (company_id, slug) DO NOTHING
      `;
    }
  }

  async listTypes(u: RequestActor): Promise<RequestType[]> {
    return this.db.withTenant(u.companyId, async (sql) => {
      await this.ensureDefaults(sql, u.companyId);
      return sql<RequestType[]>`SELECT id, slug, name, kind, form_code, brand, fields, chain, is_active, sort_order FROM request_types
                 WHERE company_id = ${u.companyId} AND (is_active OR ${isAdmin(u)}) ORDER BY sort_order, name`;
    });
  }

  private validateChain(chain: unknown): ChainEntry[] {
    if (!Array.isArray(chain) || chain.length === 0 || chain.length > 8) throw new BadRequestException('A chain needs 1 to 8 steps.');
    return chain.map((c) => { // c is untrusted JSON from the body (any, from Array.isArray); every field is checked below
      if (!ALL_ROLE_KEYS.includes(c?.role)) throw new BadRequestException('Unknown approval role.');
      if (!['approve', 'hr_review', 'fulfil'].includes(c?.action)) throw new BadRequestException('Unknown step action.');
      return { role: c.role, label: String(c.label ?? COMPANY_ROLES[c.role] ?? c.role).slice(0, 120), action: c.action, optional: c.optional === true };
    });
  }

  private validateFields(fields: unknown): FieldDef[] {
    if (!Array.isArray(fields) || fields.length > 30) throw new BadRequestException('A type can have up to 30 fields.');
    return fields.map((f) => { // untrusted JSON from the body (any, from Array.isArray); every field is checked below
      if (!/^[a-z][a-z0-9_]{0,40}$/.test(f?.key ?? '')) throw new BadRequestException('Field keys are lower-case letters, digits and underscores.');
      if (!FIELD_TYPES.includes(f.type)) throw new BadRequestException('Unknown field type.');
      return { key: f.key, label: String(f.label ?? f.key).slice(0, 120), type: f.type, required: f.required === true,
        options: f.type === 'select' ? (Array.isArray(f.options) ? f.options.map((o: unknown) => String(o).slice(0, 100)).slice(0, 30) : []) : undefined };
    });
  }

  async createType(u: RequestActor, dto: { name: string; fields: unknown; chain: unknown }): Promise<RequestTypeWritten> {
    if (!isAdmin(u)) throw new ForbiddenException('Only an administrator can add request types.');
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Give the type a name.');
    const fields = this.validateFields(dto.fields ?? []);
    const chain = this.validateChain(dto.chain);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'request';
    return this.db.withTenant(u.companyId, async (sql) => {
      const [row] = await sql<RequestTypeWritten[]>`
        INSERT INTO request_types (company_id, slug, name, kind, fields, chain, sort_order)
        VALUES (${u.companyId}, ${slug}, ${name}, 'generic', ${sql.json(fields)}, ${sql.json(chain)}, 100)
        ON CONFLICT (company_id, slug) DO NOTHING RETURNING id, slug, name, kind, fields, chain, is_active`;
      if (!row) throw new BadRequestException('A request type with that name already exists.');
      return row;
    });
  }

  async updateType(u: RequestActor, id: string, dto: { name?: string; isActive?: boolean; fields?: unknown; chain?: unknown }): Promise<RequestTypeWritten> {
    if (!isAdmin(u)) throw new ForbiddenException('Only an administrator can change request types.');
    return this.db.withTenant(u.companyId, async (sql) => {
      const [t] = await sql<{ id: string; kind: RequestKind }[]>`SELECT id, kind FROM request_types WHERE id = ${id} AND company_id = ${u.companyId}`;
      if (!t) throw new NotFoundException('Request type not found');
      // Leave and IT keep their fixed fields (they mirror the official forms); their chain and name stay editable.
      const fields = dto.fields !== undefined && t.kind === 'generic' ? this.validateFields(dto.fields) : null;
      const chain = dto.chain !== undefined ? this.validateChain(dto.chain) : null;
      const [row] = await sql<RequestTypeWritten[]>`
        UPDATE request_types SET
          name = COALESCE(${dto.name?.trim() || null}, name),
          is_active = COALESCE(${dto.isActive ?? null}, is_active),
          fields = COALESCE(${fields ? sql.json(fields) : null}::jsonb, fields),
          chain = COALESCE(${chain ? sql.json(chain) : null}::jsonb, chain),
          updated_at = now()
        WHERE id = ${id} AND company_id = ${u.companyId}
        RETURNING id, slug, name, kind, fields, chain, is_active`;
      return row;
    });
  }

  // ── Roles and profiles (admin / HR) ──────────────────────────────────────

  async listRoleHolders(u: RequestActor): Promise<RequestRoleHolders> {
    this.assertAdmin(u);
    return this.db.withTenant(u.companyId, async (sql) => {
      const holders = await sql<RequestRoleHolder[]>`
        SELECT h.role_key, h.email, (SELECT usr.id FROM users usr WHERE usr.company_id = h.company_id AND lower(usr.email) = lower(h.email) AND usr.is_active) AS user_id
        FROM request_role_holders h WHERE h.company_id = ${u.companyId} ORDER BY h.role_key, h.email`;
      return { roles: COMPANY_ROLES, holders };
    });
  }

  async setRoleHolders(u: RequestActor, roleKey: string, emails: string[]): Promise<{ roleKey: string; emails: string[] }> {
    this.assertAdmin(u);
    if (!COMPANY_ROLES[roleKey]) throw new BadRequestException('Unknown role.');
    const clean = [...new Set((emails ?? []).map((e) => String(e).trim().toLowerCase()))];
    if (clean.length > 20 || clean.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e.length > 255)) throw new BadRequestException('Enter up to 20 valid email addresses.');
    return this.db.withTenant(u.companyId, async (sql) => {
      await sql`DELETE FROM request_role_holders WHERE company_id = ${u.companyId} AND role_key = ${roleKey}`;
      for (const e of clean) {
        await sql`INSERT INTO request_role_holders (company_id, role_key, email, created_by) VALUES (${u.companyId}, ${roleKey}, ${e}, ${u.id})`;
      }
      return { roleKey, emails: clean };
    });
  }

  async setProjectDirectors(u: RequestActor, projectId: string, userIds: string[]): Promise<{ projectId: string; userIds: string[] }> {
    this.assertAdmin(u);
    const ids = [...new Set(userIds ?? [])];
    if (ids.length > 10) throw new BadRequestException('Up to 10 Projects Directors per project.');
    return this.db.withTenant(u.companyId, async (sql) => {
      const [p] = await sql<{ id: string }[]>`SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${u.companyId}`;
      if (!p) throw new NotFoundException('Project not found');
      if (ids.length) {
        const found = await sql<{ id: string }[]>`SELECT id FROM users WHERE company_id = ${u.companyId} AND is_active AND id = ANY(${ids}::uuid[])`;
        if (found.length !== ids.length) throw new BadRequestException('One of the users was not found.');
      }
      await sql`DELETE FROM request_project_roles WHERE project_id = ${projectId} AND role_key = 'projects_director'`;
      for (const id of ids) {
        await sql`INSERT INTO request_project_roles (company_id, project_id, role_key, user_id) VALUES (${u.companyId}, ${projectId}, 'projects_director', ${id})`;
      }
      return { projectId, userIds: ids };
    });
  }

  async getProjectDirectors(u: RequestActor, projectId: string): Promise<RequestProjectDirector[]> {
    return this.db.withTenant(u.companyId, (sql) => sql<RequestProjectDirector[]>`
      SELECT p.user_id, usr.first_name, usr.last_name FROM request_project_roles p JOIN users usr ON usr.id = p.user_id
      WHERE p.company_id = ${u.companyId} AND p.project_id = ${projectId} AND p.role_key = 'projects_director'`);
  }

  private assertAdmin(u: RequestActor) {
    if (!isAdmin(u)) throw new ForbiddenException('Only an administrator can do this.');
  }

  async myRoles(u: RequestActor): Promise<string[]> {
    return this.db.withTenant(u.companyId, async (sql) => [...(await this.heldRoles(sql, u))]);
  }

  private async heldRoles(sql: TransactionSql, u: RequestActor): Promise<Set<string>> {
    const rows = await sql<{ roleKey: string }[]>`SELECT role_key FROM request_role_holders WHERE company_id = ${u.companyId} AND lower(email) = lower(${u.email})`;
    return withImplied(rows.map((r) => r.roleKey), u.companyRole);
  }

  private async assertHr(sql: TransactionSql, u: RequestActor) {
    const roles = await this.heldRoles(sql, u);
    if (!isAdmin(u) && !roles.has('hr_admin_manager') && !roles.has('hr_manager')) throw new ForbiddenException('Only HR can do this.');
  }

  async upsertProfile(u: RequestActor, userId: string, dto: ProfileDto): Promise<EmployeeProfile> {
    return this.db.withTenant(u.companyId, async (sql) => {
      await this.assertHr(sql, u);
      const [target] = await sql<{ id: string }[]>`SELECT id FROM users WHERE id = ${userId} AND company_id = ${u.companyId}`;
      if (!target) throw new NotFoundException('User not found');
      if (dto.joinDate && !isIsoDate(dto.joinDate)) throw new BadRequestException('Join date must be a valid date.');
      const t = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
      const [row] = await sql<EmployeeProfile[]>`
        INSERT INTO employee_profiles (company_id, user_id, employee_no, designation, department, trade, join_date, mobile, updated_by)
        VALUES (${u.companyId}, ${userId}, ${t(dto.employeeNo, 40)}, ${t(dto.designation, 120)}, ${t(dto.department, 120)}, ${t(dto.trade, 120)},
                ${dto.joinDate ?? null}::date, ${t(dto.mobile, 50)}, ${u.id})
        ON CONFLICT (user_id) DO UPDATE SET employee_no = EXCLUDED.employee_no, designation = EXCLUDED.designation, department = EXCLUDED.department,
          trade = EXCLUDED.trade, join_date = EXCLUDED.join_date, mobile = EXCLUDED.mobile, updated_by = EXCLUDED.updated_by, updated_at = now()
        RETURNING user_id, employee_no, designation, department, trade, to_char(join_date, 'YYYY-MM-DD') AS join_date, mobile`;
      return row;
    });
  }

  async getProfile(u: RequestActor, userId: string): Promise<EmployeeProfile | null> {
    return this.db.withTenant(u.companyId, async (sql) => {
      if (userId !== u.id) await this.assertHr(sql, u);
      const [row] = await sql<EmployeeProfile[]>`SELECT user_id, employee_no, designation, department, trade, to_char(join_date, 'YYYY-MM-DD') AS join_date, mobile
                              FROM employee_profiles WHERE user_id = ${userId} AND company_id = ${u.companyId}`;
      return row ?? null;
    });
  }


  // ── Signature image ──────────────────────────────────────────────────────
  // The image is the user's own, stored under a new key on every upload: a request already signed keeps pointing
  // at the image that was on file when it was signed, even after the user replaces theirs.

  async setSignature(u: RequestActor, dataUrl: string): Promise<{ dataUrl: string } | null> {
    const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? '');
    if (!m) throw new BadRequestException('Upload a PNG or JPEG image.');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length === 0 || buf.length > MAX_SIGNATURE_BYTES) throw new BadRequestException('The signature image must be under 70 KB. Crop it closely and try again.');
    const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const jpg = buf[0] === 0xff && buf[1] === 0xd8;
    if (m[1] === 'png' ? !png : !jpg) throw new BadRequestException('The file is not a valid image.');
    const ext = png ? 'png' : 'jpg';
    const key = `${u.companyId}/signatures/${u.id}/${randomUUID()}.${ext}`;
    await this.storage.upload(key, buf, png ? 'image/png' : 'image/jpeg');
    await this.db.withTenant(u.companyId, (sql) => sql`
      INSERT INTO user_signatures (user_id, company_id, storage_key, content_type) VALUES (${u.id}, ${u.companyId}, ${key}, ${png ? 'image/png' : 'image/jpeg'})
      ON CONFLICT (user_id) DO UPDATE SET storage_key = EXCLUDED.storage_key, content_type = EXCLUDED.content_type, updated_at = now()`);
    return this.getSignature(u);
  }

  async getSignature(u: RequestActor): Promise<{ dataUrl: string } | null> {
    const [row] = await this.db.withTenant(u.companyId, (sql) => sql<{ storageKey: string; contentType: string }[]>`SELECT storage_key, content_type FROM user_signatures WHERE user_id = ${u.id}`);
    if (!row) return null;
    const buf = await this.storage.download(row.storageKey);
    return { dataUrl: `data:${row.contentType};base64,${buf.toString('base64')}` };
  }

  async removeSignature(u: RequestActor): Promise<{ removed: boolean }> {
    await this.db.withTenant(u.companyId, (sql) => sql`DELETE FROM user_signatures WHERE user_id = ${u.id}`);
    return { removed: true };
  }

  // ── Submit ───────────────────────────────────────────────────────────────

  async create(u: RequestActor, dto: CreateRequestDto): Promise<RequestDetail<Date>> {
    const result = await this.db.withTenant(u.companyId, async (sql) => {
      await this.ensureDefaults(sql, u.companyId);
      const [type] = await sql<Pick<RequestType, 'id' | 'slug' | 'name' | 'kind' | 'fields' | 'chain'>[]>`SELECT id, slug, name, kind, fields, chain FROM request_types WHERE company_id = ${u.companyId} AND slug = ${dto.typeSlug} AND is_active`;
      if (!type) throw new NotFoundException('Request type not found');
      const data = this.validateData(type, dto.data ?? {});

      let project: { id: string; name: string } | undefined;
      if (dto.projectId) {
        [project] = await sql<{ id: string; name: string }[]>`SELECT id, name FROM projects WHERE id = ${dto.projectId} AND company_id = ${u.companyId}`;
        if (!project) throw new NotFoundException('Project not found');
      }
      const [profile] = await sql<Omit<EmployeeProfile, 'userId'>[]>`SELECT employee_no, designation, department, trade, to_char(join_date, 'YYYY-MM-DD') AS join_date, mobile
                                  FROM employee_profiles WHERE user_id = ${u.id}`;
      const [me] = await sql<{ firstName: string; lastName: string; email: string; phone: string | null }[]>`SELECT first_name, last_name, email, phone FROM users WHERE id = ${u.id}`;
      const [mySig] = await sql<StorageKeyRow[]>`SELECT storage_key FROM user_signatures WHERE user_id = ${u.id}`;
      const requesterName = `${me.firstName ?? ''} ${me.lastName ?? ''}`.trim();
      if (!requesterName) throw new BadRequestException('Your profile has no name yet. Ask an administrator to add your first and last name, then submit again.');
      // The details printed on the form are copied now, so a later profile change never rewrites a submitted request.
      data.employee = {
        name: requesterName, email: me.email, mobile: profile?.mobile ?? me.phone ?? null,
        employeeNo: profile?.employeeNo ?? null, designation: profile?.designation ?? null, department: profile?.department ?? null,
        trade: profile?.trade ?? null, joinDate: profile?.joinDate ?? null, project: project?.name ?? null,
        signatureKey: mySig?.storageKey ?? null,
      };
      data.employee = { ...data.employee, ...typedDetails(data) };

      const [line] = await sql<{ managerId: string }[]>`SELECT wrl.manager_id FROM workforce_reporting_lines wrl JOIN users m ON m.id = wrl.manager_id AND m.is_active
                               WHERE wrl.user_id = ${u.id}`;
      const directors: UserIdRow[] = dto.projectId
        ? await sql<UserIdRow[]>`SELECT user_id FROM request_project_roles WHERE project_id = ${dto.projectId} AND role_key = 'projects_director'`
        : [];
      const steps = buildSteps(type.chain, { direct: line?.managerId ?? null, projectDirectors: directors.map((d) => d.userId) });

      const [req] = await sql<{ id: string; number: number }[]>`
        INSERT INTO requests (company_id, type_id, requester_id, project_id, data)
        VALUES (${u.companyId}, ${type.id}, ${u.id}, ${dto.projectId ?? null}, ${sql.json(asJson(data))})
        RETURNING id, number`;
      for (const s of steps) {
        await sql`INSERT INTO request_steps (company_id, request_id, seq, role_key, label, action, user_id)
                  VALUES (${u.companyId}, ${req.id}, ${s.seq}, ${s.role}, ${s.label}, ${s.action}, ${s.userId})`;
      }
      await this.event(sql, u, req.id, 'submitted', { type: type.slug });
      const notify = await this.activateNext(sql, u, req.id, 0, dto.projectId ?? null);
      return { id: req.id, number: req.number, typeName: type.name, notify };
    });
    await this.send(u.companyId, result.notify, { id: result.id, projectId: dto.projectId ?? null, typeName: result.typeName, requester: u });
    return this.get(u, result.id);
  }

  private validateData(type: RequestTypeRules, raw: Record<string, unknown>): RequestData {
    try {
      if (type.kind === 'leave') return validateLeaveData(raw);
      if (type.kind === 'it') return validateItData(raw);
      return validateGenericData(raw, type.fields);
    } catch (e) {
      if (e instanceof RequestValidationError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  private async event(sql: TransactionSql, u: RequestActor, requestId: string, action: string, detail: Record<string, unknown> = {}) {
    await sql`INSERT INTO request_events (company_id, request_id, actor_id, action, detail) VALUES (${u.companyId}, ${requestId}, ${u.id}, ${action}, ${sql.json(detail)})`;
  }

  /**
   * Activates the next waiting step after `fromSeq`. A person never approves their own request: an approval step
   * that belongs to the requester is skipped (and logged). When no step is left the request is finished.
   * Returns the user ids to notify (the step's people, or the requester when the request ended).
   */
  private async activateNext(sql: TransactionSql, u: RequestActor, requestId: string, fromSeq: number, projectId: string | null): Promise<StepNotice> {
    const [req] = await sql<{ requesterId: string }[]>`SELECT requester_id FROM requests WHERE id = ${requestId}`;
    const [requester] = await sql<{ email: string; companyRole: string }[]>`SELECT email, company_role FROM users WHERE id = ${req.requesterId}`;
    const requesterRoles = await sql<{ roleKey: string }[]>`SELECT role_key FROM request_role_holders WHERE company_id = ${u.companyId} AND lower(email) = lower(${requester.email})`;
    const roles = withImplied(requesterRoles.map((r) => r.roleKey), requester.companyRole);
    const steps = await sql<StepRow[]>`SELECT id, seq, role_key, action, user_id FROM request_steps WHERE request_id = ${requestId} AND seq > ${fromSeq} AND status = 'waiting' ORDER BY seq`;
    for (const s of steps) {
      const own = s.action === 'approve' && (s.userId === req.requesterId || (!s.userId && roles.has(s.roleKey)));
      if (own) {
        await sql`UPDATE request_steps SET status = 'skipped', comment = 'Skipped: the requester holds this role' WHERE id = ${s.id}`;
        await this.event(sql, u, requestId, 'step_skipped', { role: s.roleKey });
        continue;
      }
      await sql`UPDATE request_steps SET status = 'active' WHERE id = ${s.id}`;
      return { userIds: await this.stepRecipients(sql, u.companyId, s, projectId), kind: 'action' };
    }
    const last = await sql<{ action: RequestChainAction }[]>`SELECT action FROM request_steps WHERE request_id = ${requestId} AND status = 'done' ORDER BY seq DESC LIMIT 1`;
    const closed = last[0]?.action === 'fulfil';
    await sql`UPDATE requests SET status = ${closed ? 'closed' : 'approved'}, closed_at = now(), updated_at = now() WHERE id = ${requestId}`;
    await this.event(sql, u, requestId, closed ? 'closed' : 'approved');
    return { userIds: [req.requesterId], kind: 'finished' };
  }

  private async stepRecipients(sql: TransactionSql, companyId: string, step: Pick<StepRow, 'userId' | 'roleKey'>, projectId: string | null): Promise<string[]> {
    if (step.userId) return [step.userId];
    if (step.roleKey === 'projects_director') {
      const rows = await sql<UserIdRow[]>`SELECT user_id FROM request_project_roles WHERE project_id = ${projectId} AND role_key = 'projects_director'`;
      return rows.map((r) => r.userId);
    }
    const rows = await sql<{ id: string }[]>`SELECT usr.id FROM request_role_holders h JOIN users usr ON usr.company_id = h.company_id AND lower(usr.email) = lower(h.email) AND usr.is_active
                           WHERE h.company_id = ${companyId} AND h.role_key = ${step.roleKey}
                           UNION SELECT id FROM users WHERE company_id = ${companyId} AND is_active AND company_role::text = ANY(${[...(ROLES_BY_COMPANY_ROLE[step.roleKey] ?? [])]}::text[])`;
    return rows.map((r) => r.id);
  }

  private async send(companyId: string, n: StepNotice, ctx: { id: string; projectId: string | null; typeName: string; requester: RequestActor; outcome?: string }) {
    for (const userId of n.userIds) {
      try {
        await this.notifications.create(companyId, {
          userId, type: n.kind === 'action' ? 'request_action' : 'request_update',
          title: n.kind === 'action' ? `${ctx.typeName}: your action is needed` : `Your ${ctx.typeName.toLowerCase()} was ${ctx.outcome ?? 'completed'}`,
          body: n.kind === 'action' ? `From ${ctx.requester.firstName ?? ''} ${ctx.requester.lastName ?? ''}`.trim() : undefined,
          resourceType: 'request', resourceId: ctx.id, projectId: ctx.projectId ?? undefined, createdBy: ctx.requester.id,
          category: 'deadline', priority: n.kind === 'action' ? 'high' : 'normal', actionRequired: n.kind === 'action',
        });
      } catch (err) {
        this.logger.warn(`Request notification failed for ${userId}: ${errorMessage(err)}`);
      }
    }
  }

  // ── Read ─────────────────────────────────────────────────────────────────

  async listMine(u: RequestActor, team?: string): Promise<MyRequestListItem<Date>[]> {
    const t = team && TEAMS[team] ? team : null;
    return this.db.withTenant(u.companyId, (sql) => sql<MyRequestListItem<Date>[]>`
      SELECT r.id, r.number, r.status, r.project_id, r.submitted_at, r.closed_at, r.data, t.slug AS type_slug, t.name AS type_name, t.kind AS type_kind,
             usr.first_name AS requester_first_name, usr.last_name AS requester_last_name,
             (SELECT s.label FROM request_steps s WHERE s.request_id = r.id AND s.status = 'active') AS waiting_for
      FROM requests r JOIN request_types t ON t.id = r.type_id JOIN users usr ON usr.id = r.requester_id
      WHERE r.company_id = ${u.companyId} AND r.requester_id = ${u.id} AND (${t}::text IS NULL OR r.data->>'team' = ${t})
      ORDER BY r.submitted_at DESC LIMIT 200`);
  }

  async inbox(u: RequestActor, team?: string): Promise<InboxRequestListItem<Date>[]> {
    const t = team && TEAMS[team] ? team : null;
    return this.db.withTenant(u.companyId, async (sql) => {
      const roles = [...(await this.heldRoles(sql, u))];
      return sql<InboxRequestListItem<Date>[]>`
        SELECT r.id, r.number, r.status, r.project_id, r.submitted_at, r.data, t.slug AS type_slug, t.name AS type_name, t.kind AS type_kind,
               usr.first_name AS requester_first_name, usr.last_name AS requester_last_name,
               s.id AS step_id, s.label AS step_label, s.action AS step_action
        FROM request_steps s
        JOIN requests r ON r.id = s.request_id AND r.status = 'pending'
        JOIN request_types t ON t.id = r.type_id
        JOIN users usr ON usr.id = r.requester_id
        WHERE s.company_id = ${u.companyId} AND s.status = 'active' AND (${t}::text IS NULL OR r.data->>'team' = ${t})
          AND ( s.user_id = ${u.id}
             OR (s.user_id IS NULL AND s.role_key = ANY(${roles}::text[]))
             OR (s.user_id IS NULL AND s.role_key = 'projects_director' AND EXISTS (
                   SELECT 1 FROM request_project_roles p WHERE p.project_id = r.project_id AND p.user_id = ${u.id} AND p.role_key = 'projects_director')) )
        ORDER BY r.submitted_at`;
    });
  }

  /** Every request in the company, for administrators, so none can sit unseen. */
  async listAll(u: RequestActor, team?: string): Promise<MyRequestListItem<Date>[]> {
    this.assertAdmin(u);
    const t = team && TEAMS[team] ? team : null;
    return this.db.withTenant(u.companyId, (sql) => sql<MyRequestListItem<Date>[]>`
      SELECT r.id, r.number, r.status, r.project_id, r.submitted_at, r.closed_at, r.data, t.slug AS type_slug, t.name AS type_name, t.kind AS type_kind,
             usr.first_name AS requester_first_name, usr.last_name AS requester_last_name,
             (SELECT s.label FROM request_steps s WHERE s.request_id = r.id AND s.status = 'active') AS waiting_for
      FROM requests r JOIN request_types t ON t.id = r.type_id JOIN users usr ON usr.id = r.requester_id
      WHERE r.company_id = ${u.companyId} AND (${t}::text IS NULL OR r.data->>'team' = ${t})
      ORDER BY r.submitted_at DESC LIMIT 500`);
  }

  /** Everything the paper form and the screen need. Visible to the requester, the people in the chain, and administrators. */
  async get(u: RequestActor, id: string): Promise<RequestDetail<Date>> {
    return this.db.withTenant(u.companyId, async (sql) => {
      const [r] = await sql<RequestDetailRow[]>`
        SELECT r.id, r.number, r.status, r.project_id, r.requester_id, r.data, r.hr_data, r.fulfil_data, r.submitted_at, r.closed_at,
               t.slug AS type_slug, t.name AS type_name, t.kind AS type_kind, t.form_code, t.brand, t.fields,
               usr.first_name AS requester_first_name, usr.last_name AS requester_last_name, p.name AS project_name
        FROM requests r JOIN request_types t ON t.id = r.type_id JOIN users usr ON usr.id = r.requester_id LEFT JOIN projects p ON p.id = r.project_id
        WHERE r.id = ${id} AND r.company_id = ${u.companyId}`;
      if (!r) throw new NotFoundException('Request not found');
      const steps = await sql<RequestStepRecord<Date>[]>`
        SELECT s.id, s.seq, s.role_key, s.label, s.action, s.user_id, s.status, s.acted_at, s.comment, s.signature_key,
               a.first_name AS acted_by_first_name, a.last_name AS acted_by_last_name
        FROM request_steps s LEFT JOIN users a ON a.id = s.acted_by WHERE s.request_id = ${id} ORDER BY s.seq`;
      const roles = await this.heldRoles(sql, u);
      const directors = await sql<UserIdRow[]>`SELECT user_id FROM request_project_roles WHERE project_id = ${r.projectId} AND role_key = 'projects_director'`;
      const dirIds = directors.map((d) => d.userId);
      const inChain = steps.some((s) => (s.userId ? s.userId === u.id : s.roleKey === 'projects_director' ? dirIds.includes(u.id) : roles.has(s.roleKey)));
      if (r.requesterId !== u.id && !isAdmin(u) && !inChain) throw new NotFoundException('Request not found');
      const events = await sql<RequestEvent<Date>[]>`SELECT e.action, e.detail, e.created_at, usr.first_name, usr.last_name FROM request_events e LEFT JOIN users usr ON usr.id = e.actor_id
                               WHERE e.request_id = ${id} ORDER BY e.created_at`;
      const active = steps.find((s) => s.status === 'active');
      const canAct = !!active && r.status === 'pending' && canActOnStep({ role: active.roleKey, userId: active.userId }, u, roles, dirIds) && r.requesterId !== u.id
        ? { stepId: active.id, action: active.action } : null;
      const hrRoleHolder = isAdmin(u) || roles.has('hr_admin_manager') || roles.has('hr_manager');
      return { ...r, steps, events, canAct, canEditHr: hrRoleHolder && r.typeKind === 'leave' && r.status !== 'cancelled', canEdit: r.requesterId === u.id && r.status === 'pending' && !steps.some((s) => s.status === 'done') };
    });
  }

  // ── Act ──────────────────────────────────────────────────────────────────

  async decide(u: RequestActor, requestId: string, stepId: string, decision: 'approve' | 'reject', dto: { comment?: string; fulfilNotes?: string }): Promise<RequestDetail<Date>> {
    const comment = dto.comment?.trim().slice(0, 1000) || null;
    if (decision === 'reject' && !comment) throw new BadRequestException('Give a reason when rejecting.');
    const out = await this.db.withTenant(u.companyId, async (sql) => {
      const [r] = await sql<{ id: string; status: RequestStatus; requesterId: string; projectId: string | null; typeName: string; requesterFirstName: string; requesterLastName: string }[]>`SELECT r.id, r.status, r.requester_id, r.project_id, t.name AS type_name,
                                   (SELECT first_name FROM users WHERE id = r.requester_id) AS requester_first_name, (SELECT last_name FROM users WHERE id = r.requester_id) AS requester_last_name
                            FROM requests r JOIN request_types t ON t.id = r.type_id
                            WHERE r.id = ${requestId} AND r.company_id = ${u.companyId} FOR UPDATE OF r`;
      if (!r) throw new NotFoundException('Request not found');
      const [s] = await sql<(StepRow & { status: RequestStepStatus })[]>`SELECT id, seq, role_key, action, user_id, status FROM request_steps WHERE id = ${stepId} AND request_id = ${requestId}`;
      if (!s) throw new NotFoundException('Step not found');
      if (r.status !== 'pending' || s.status !== 'active') throw new BadRequestException('This step is no longer waiting for action.');
      if (r.requesterId === u.id) throw new ForbiddenException('You cannot act on your own request.');
      const roles = await this.heldRoles(sql, u);
      const dirs = await sql<UserIdRow[]>`SELECT user_id FROM request_project_roles WHERE project_id = ${r.projectId} AND role_key = 'projects_director'`;
      if (!canActOnStep({ role: s.roleKey, userId: s.userId }, u, roles, dirs.map((d) => d.userId))) throw new ForbiddenException('This step is not assigned to you.');

      const [sig] = await sql<StorageKeyRow[]>`SELECT storage_key FROM user_signatures WHERE user_id = ${u.id}`;
      if (decision === 'reject') {
        await sql`UPDATE request_steps SET status = 'rejected', acted_by = ${u.id}, acted_at = now(), comment = ${comment} WHERE id = ${stepId}`;
        await sql`UPDATE request_steps SET status = 'skipped' WHERE request_id = ${requestId} AND status IN ('waiting', 'active') AND id <> ${stepId}`;
        await sql`UPDATE requests SET status = 'rejected', closed_at = now(), updated_at = now() WHERE id = ${requestId}`;
        await this.event(sql, u, requestId, 'rejected', { role: s.roleKey, comment });
        return { notify: { userIds: [r.requesterId], kind: 'finished' as const }, outcome: 'rejected', r };
      }
      await sql`UPDATE request_steps SET status = 'done', acted_by = ${u.id}, acted_at = now(), comment = ${comment}, signature_key = ${sig?.storageKey ?? null} WHERE id = ${stepId}`;
      if (s.action === 'fulfil') {
        const notes = dto.fulfilNotes?.trim().slice(0, 2000) || null;
        await sql`UPDATE requests SET fulfil_data = ${sql.json({ notes, doneBy: u.id, doneAt: new Date().toISOString() })}, updated_at = now() WHERE id = ${requestId}`;
      }
      await this.event(sql, u, requestId, s.action === 'fulfil' ? 'fulfilled' : 'approved', { role: s.roleKey, comment });
      const notify = await this.activateNext(sql, u, requestId, s.seq, r.projectId);
      return { notify, outcome: 'approved', r };
    });
    const from = { ...u, firstName: out.r.requesterFirstName, lastName: out.r.requesterLastName };
    await this.send(u.companyId, out.notify, { id: requestId, projectId: out.r.projectId ?? null, typeName: out.r.typeName, requester: from, outcome: out.outcome });
    return this.get(u, requestId);
  }

  async editData(u: RequestActor, id: string, data: Record<string, unknown>): Promise<RequestDetail<Date>> {
    await this.db.withTenant(u.companyId, async (sql) => {
      const [r] = await sql<(RequestTypeRules & { status: RequestStatus; requesterId: string; data: RequestData })[]>`SELECT r.status, r.requester_id, r.data, t.kind, t.fields FROM requests r JOIN request_types t ON t.id = r.type_id
                            WHERE r.id = ${id} AND r.company_id = ${u.companyId} FOR UPDATE OF r`;
      if (!r || r.requesterId !== u.id) throw new NotFoundException('Request not found');
      const [{ done }] = await sql<{ done: number }[]>`SELECT count(*)::int AS done FROM request_steps WHERE request_id = ${id} AND status = 'done'`;
      if (r.status !== 'pending' || done > 0) throw new BadRequestException('A request can only be edited before anyone has approved it.');
      const next = this.validateData(r, data ?? {});
      next.employee = r.data.employee;
      next.employee = { ...next.employee, ...typedDetails(next) };
      await sql`UPDATE requests SET data = ${sql.json(asJson(next))}, updated_at = now() WHERE id = ${id}`;
      await this.event(sql, u, id, 'edited');
    });
    return this.get(u, id);
  }

  async cancel(u: RequestActor, id: string): Promise<RequestDetail<Date>> {
    await this.db.withTenant(u.companyId, async (sql) => {
      const [r] = await sql<{ status: RequestStatus; requesterId: string }[]>`SELECT status, requester_id FROM requests WHERE id = ${id} AND company_id = ${u.companyId} FOR UPDATE`;
      if (!r || r.requesterId !== u.id) throw new NotFoundException('Request not found');
      if (r.status !== 'pending') throw new BadRequestException('Only a pending request can be cancelled.');
      await sql`UPDATE request_steps SET status = 'skipped' WHERE request_id = ${id} AND status IN ('waiting', 'active')`;
      await sql`UPDATE requests SET status = 'cancelled', closed_at = now(), updated_at = now() WHERE id = ${id}`;
      await this.event(sql, u, id, 'cancelled');
    });
    return this.get(u, id);
  }

  /** The printed form, in the official layout, for whoever may see the request. Safe at any stage: it shows a mark until fully approved. */
  async pdf(u: RequestActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const r = await this.get(u, id);
    const fetch = async (key: unknown): Promise<Buffer | null> => {
      if (typeof key !== 'string' || !key) return null;
      try { return await this.storage.download(key); } catch { return null; }
    };
    const emp = r.data.employee;
    let reqSig = await fetch(emp?.signatureKey);
    if (!reqSig) {
      const [cur] = await this.db.withTenant(u.companyId, (sql) => sql<StorageKeyRow[]>`SELECT storage_key FROM user_signatures WHERE user_id = ${r.requesterId}`);
      reqSig = await fetch(cur?.storageKey);
    }
    const steps = await Promise.all(r.steps.map(async (st) => ({
      id: st.id, roleKey: st.roleKey, label: st.label, status: st.status, actedAt: st.actedAt,
      comment: st.comment, actedByName: `${st.actedByFirstName ?? ''} ${st.actedByLastName ?? ''}`.trim(), signature: await fetch(st.signatureKey),
    })));
    const buffer = await buildRequestPdf({
      number: r.number, status: r.status, typeName: r.typeName, typeKind: r.typeKind,
      formCode: r.formCode ?? null, brand: r.brand ?? 'm4', data: r.data, hrData: r.hrData ?? {},
      fulfilData: r.fulfilData ?? {}, fields: r.fields ?? [],
      requesterName: `${r.requesterFirstName} ${r.requesterLastName}`, requesterSignature: reqSig, submittedAt: r.submittedAt,
      projectName: r.projectName ?? null, steps,
    });
    const prefix = r.typeKind === 'leave' ? 'LV' : r.typeKind === 'it' ? 'IT' : 'RQ';
    return { buffer, filename: `${prefix}-${String(r.number).padStart(4, '0')}.pdf` };
  }

  /** HR's section of the leave form. Editable by HR (and administrators) while the request is not cancelled. */
  async updateHrData(u: RequestActor, id: string, raw: Record<string, unknown>): Promise<RequestDetail<Date>> {
    await this.db.withTenant(u.companyId, async (sql) => {
      await this.assertHr(sql, u);
      const [r] = await sql<{ kind: RequestKind; status: RequestStatus }[]>`SELECT t.kind, r.status FROM requests r JOIN request_types t ON t.id = r.type_id WHERE r.id = ${id} AND r.company_id = ${u.companyId} FOR UPDATE OF r`;
      if (!r) throw new NotFoundException('Request not found');
      if (r.kind !== 'leave' || r.status === 'cancelled') throw new BadRequestException('HR details apply to leave requests only.');
      const date = (k: string) => { const v = raw[k]; if (v == null || v === '') return null; if (!isIsoDate(v)) throw new BadRequestException(`${k} must be a valid date.`); return v; };
      const num = (k: string) => { const v = raw[k]; if (v == null || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n < -366 || n > 3660) throw new BadRequestException(`${k} must be a number.`); return n; };
      const text = (k: string, n: number) => (typeof raw[k] === 'string' && (raw[k] as string).trim() ? (raw[k] as string).trim().slice(0, n) : null);
      const hr = {
        lastLeaveFrom: date('lastLeaveFrom'), lastLeaveTo: date('lastLeaveTo'), lastLeaveDays: num('lastLeaveDays'), delayDays: num('delayDays'),
        entitledDays: num('entitledDays'), newBalance: num('newBalance'),
        passportExpiry: date('passportExpiry'), visaExpiry: date('visaExpiry'), labourCardExpiry: date('labourCardExpiry'),
        ticketEligible: typeof raw.ticketEligible === 'boolean' ? raw.ticketEligible : null,
        remarks: text('remarks', 500), comments: text('comments', 2000),
      };
      await sql`UPDATE requests SET hr_data = ${sql.json(hr)}, updated_at = now() WHERE id = ${id}`;
      await this.event(sql, u, id, 'hr_updated');
    });
    return this.get(u, id);
  }
}
