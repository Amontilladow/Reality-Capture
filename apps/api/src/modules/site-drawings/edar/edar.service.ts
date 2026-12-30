import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { REVIEWER_SQL } from './edar-queries';
import type { TransactionSql } from 'postgres';
import {
  EDAR_ASSIGN_REVIEWER_ROLES,
  EDAR_CODE_TO_STATUS, EDAR_DEFAULT_SLA, EDAR_ESCALATION_COMPANY_ROLES, EDAR_REVIEWER_COMPANY_ROLES, M4_RELEASE_STATUS_LABELS,
  addSlaHours, canBeAssignedEdarByRole, canViewUnreleasedOriginalByRole, canReviewEdarByRole, isConsultantApproved, isEdarActionClosed,
  type Actor, type CompanyRole, type EdarAction, type EdarActionStatus, type EdarComment, type EdarConsultantCode, type EdarCycle,
  type EdarDashboard, type EdarDrawingReview, type EdarEvent, type EdarEvidence, type EdarProjectSettings, type EdarReleaseRecord,
  type M4ReleaseStatus, type SiteDrawingWorkflowStatus,
} from '@engineeringos/types';
import { asJson, DatabaseService } from '../../../database/database.service';
import { assertProjectInCompany } from '../../../database/assert-project-in-company';
import { ProjectAccessService } from '../../../common/authorization/project-access.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { StorageService } from '../../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../../storage/storage-ownership';
import { SIGNED_URL_TTL_SECONDS } from '../../storage/signed-url-ttl';
import { SiteDrawingsService } from '../site-drawings.service';
import { errorMessage } from '../../../common/exceptions/error-message';
import { isAtLeast } from '../../workforce/workforce-role.util';
import { fileExtensionOf } from '@engineeringos/types';

// ════════════════════════════════════════════════════════════════════════════
// Engineering Drawing Assurance & Release: the review workflow inside the existing Projects Documents Hub.
//
//   DC submits (consultant code A/B + comments, drawing or package level) -> 24 h SLA starts, reviewers notified
//   Responsible reviewer: A accept & release | B assign actions to engineers | C hold for clarification
//   Engineer responds (+ revised drawing / evidence) -> reviewer verifies (never the person who rectified)
//   All actions closed -> reviewer issues the immutable, revision-specific M4 Engineering Release
//
// Every transition writes drawing_review_events and audit_log. The database triggers of migration 137 keep the
// status honest on paths that are not this service (imports, sync, new revisions, consultant status changes).
// ════════════════════════════════════════════════════════════════════════════

export interface EdarCommentInput {
  text: string;
  scope: 'drawing' | 'package';
  drawingId?: string;
  drawingIds?: string[];
  packageLabel?: string;
  importBatchId?: string;
  pageRef?: string;
  locationRef?: string;
  discipline?: string;
  requiredAction?: string;
}

export interface EdarSubmitInput {
  drawingIds: string[];
  consultantCode: EdarConsultantCode;
  note?: string;
  packageLabel?: string;
  importBatchId?: string;
  comments?: EdarCommentInput[];
}

export interface EdarAssignInput {
  applicabilityIds: string[];
  assignedTo: string;
  instructions?: string;
  dueDate?: string;
  requiresDrawingChange?: boolean;
  requiresExternalApproval?: boolean;
  discipline?: string;
}

type Sql = TransactionSql;
type User = Actor;

// Engineering reviewers (EDAR_REVIEWER_COMPANY_ROLES, which includes super_admin) plus company administrators and
// above by role weight: who may change the review settings and read the release reconciliation.
const canManageEdar = (u: User): boolean => canReviewEdarByRole(u.companyRole) || isAtLeast(u.companyRole, 'company_admin');

const MAX_DRAWINGS_PER_SUBMISSION = 200;

interface CycleRow {
  id: string; companyId: string; projectId: string; drawingId: string; revisionId: string; status: M4ReleaseStatus;
  origin: EdarCycle['origin']; holdKind: EdarCycle['holdKind']; holdReason: string | null; holdClarification: string | null;
  consultantStatus: SiteDrawingWorkflowStatus | null; submittedBy: string | null; submittedAt: Date | null; submissionNote: string | null;
  slaDueAt: Date | null; reminderDueAt: Date | null; escalationDueAt: Date | null; firstDispositionAt: Date | null;
  responsibleReviewerId: string | null; closedAt: Date | null; closedReason: EdarCycle['closedReason']; createdAt: Date;
}

interface DrawingCtx {
  drawingId: string; drawingNumber: string; drawingTitle: string; documentCategory: string;
  revisionId: string | null; revisionNumber: string | null; workflowStatus: SiteDrawingWorkflowStatus | null; isSuperseded: boolean;
  m4ReleaseStatus: M4ReleaseStatus | null;
}

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

@Injectable()
export class EdarService {
  private readonly logger = new Logger(EdarService.name);
  constructor(
    private readonly db: DatabaseService,
    private readonly access: ProjectAccessService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly drawings: SiteDrawingsService,
  ) {}

  // ── Permissions ───────────────────────────────────────────────────────────
  private async assertAccess(u: User, projectId: string): Promise<void> {
    await assertProjectInCompany(this.db, u.companyId, projectId);
    if (!(await this.access.canAccessProject({ companyId: u.companyId, id: u.id, companyRole: u.companyRole }, projectId))) {
      throw new ForbiddenException('You do not have access to this project.');
    }
  }

  private async assertReviewer(u: User, projectId: string): Promise<void> {
    await this.assertAccess(u, projectId);
    if (!canReviewEdarByRole(u.companyRole)) {
      throw new ForbiddenException({ code: 'EDAR_NOT_REVIEWER', message: 'Only a responsible engineering reviewer (Technical Manager, Technical Coordinator, Architect, Electrical or Mechanical Engineer) can do this.' });
    }
  }

  // ── Settings ──────────────────────────────────────────────────────────────
  async getSettings(companyId: string, projectId: string): Promise<EdarProjectSettings> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, (sql) => this.loadSettings(sql, projectId));
  }

  private async loadSettings(sql: Sql, projectId: string): Promise<EdarProjectSettings> {
    const [r] = await sql<Record<string, unknown>[]>`SELECT * FROM edar_project_settings WHERE project_id = ${projectId}`;
    if (!r) {
      return { projectId, codeALabel: 'Code A: Approved', codeADescription: null, codeBLabel: 'Code B: Approved with comments', codeBDescription: null, defaultReviewerId: null, ...EDAR_DEFAULT_SLA };
    }
    return {
      projectId, codeALabel: r.codeALabel as string, codeADescription: (r.codeADescription as string | null) ?? null,
      codeBLabel: r.codeBLabel as string, codeBDescription: (r.codeBDescription as string | null) ?? null,
      defaultReviewerId: (r.defaultReviewerId as string | null) ?? null,
      slaHours: Number(r.slaHours), reminderHours: Number(r.reminderHours), escalationHours: Number(r.escalationHours),
      workingHoursEnabled: Boolean(r.workingHoursEnabled), workingDays: (r.workingDays as number[]).map(Number),
      workingStart: String(r.workingStart).slice(0, 5), workingEnd: String(r.workingEnd).slice(0, 5), timeZone: r.timeZone as string,
    };
  }

  async updateSettings(u: User, projectId: string, patch: Partial<Omit<EdarProjectSettings, 'projectId'>>): Promise<EdarProjectSettings> {
    await this.assertAccess(u, projectId);
    if (!canManageEdar(u)) {
      throw new ForbiddenException('Only an engineering reviewer or a company administrator can change the engineering review settings.');
    }
    return this.db.withTenant(u.companyId, async (sql) => {
      const cur = await this.loadSettings(sql, projectId);
      const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as EdarProjectSettings;
      if (!(next.reminderHours < next.escalationHours && next.escalationHours < next.slaHours)) {
        throw new BadRequestException('The reminder must come before the escalation, and the escalation before the SLA deadline.');
      }
      if (!/^\d{2}:\d{2}$/.test(next.workingStart) || !/^\d{2}:\d{2}$/.test(next.workingEnd) || next.workingStart >= next.workingEnd) {
        throw new BadRequestException('Working hours must be HH:MM, with the start before the end.');
      }
      if (!next.workingDays.length || next.workingDays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
        throw new BadRequestException('Working days are 1 (Monday) to 7 (Sunday), at least one.');
      }
      try { new Intl.DateTimeFormat('en', { timeZone: next.timeZone }); } catch { throw new BadRequestException(`Unknown time zone "${next.timeZone}".`); }
      if (next.defaultReviewerId) await this.assertReviewerUser(sql, u.companyId, projectId, next.defaultReviewerId);
      await sql`
        INSERT INTO edar_project_settings (project_id, company_id, code_a_label, code_a_description, code_b_label, code_b_description,
          sla_hours, reminder_hours, escalation_hours, working_hours_enabled, working_days, working_start, working_end, time_zone,
          default_reviewer_id, updated_by, updated_at)
        VALUES (${projectId}, ${u.companyId}, ${next.codeALabel}, ${next.codeADescription}, ${next.codeBLabel}, ${next.codeBDescription},
          ${next.slaHours}, ${next.reminderHours}, ${next.escalationHours}, ${next.workingHoursEnabled}, ${next.workingDays}, ${next.workingStart},
          ${next.workingEnd}, ${next.timeZone}, ${next.defaultReviewerId}, ${u.id}, now())
        ON CONFLICT (project_id) DO UPDATE SET code_a_label = EXCLUDED.code_a_label, code_a_description = EXCLUDED.code_a_description,
          code_b_label = EXCLUDED.code_b_label, code_b_description = EXCLUDED.code_b_description, sla_hours = EXCLUDED.sla_hours,
          reminder_hours = EXCLUDED.reminder_hours, escalation_hours = EXCLUDED.escalation_hours, working_hours_enabled = EXCLUDED.working_hours_enabled,
          working_days = EXCLUDED.working_days, working_start = EXCLUDED.working_start, working_end = EXCLUDED.working_end,
          time_zone = EXCLUDED.time_zone, default_reviewer_id = EXCLUDED.default_reviewer_id, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await this.audit(sql, u, projectId, 'edar.settings_updated', 'project', projectId, { patch });
      return this.loadSettings(sql, projectId);
    });
  }

  private async assertReviewerUser(sql: Sql, companyId: string, projectId: string, userId: string): Promise<void> {
    const [r] = await sql<{ companyRole: CompanyRole; isActive: boolean }[]>`SELECT company_role, is_active FROM users WHERE id = ${userId} AND company_id = ${companyId}`;
    if (!r || !r.isActive || !canReviewEdarByRole(r.companyRole)) throw new BadRequestException('Choose an active engineering reviewer.');
    if (!(await this.access.canAccessProject({ companyId, id: userId, companyRole: r.companyRole }, projectId))) throw new BadRequestException('The reviewer must be a member of this project.');
  }

  // ── Loading ───────────────────────────────────────────────────────────────
  private async loadDrawing(sql: Sql, projectId: string, drawingId: string): Promise<DrawingCtx> {
    const [d] = await sql<DrawingCtx[]>`
      SELECT d.id AS drawing_id, d.drawing_number, d.drawing_title, d.document_category, r.id AS revision_id, r.revision_number,
             r.workflow_status, coalesce(r.is_superseded, false) AS is_superseded, r.m4_release_status
      FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
      WHERE d.id = ${drawingId} AND d.project_id = ${projectId}`;
    if (!d) throw new NotFoundException('Drawing not found in this project.');
    if (d.documentCategory !== 'SITE_DRAWING') throw new BadRequestException('Engineering review and release applies to Site Drawings only.');
    if (!d.revisionId) throw new BadRequestException(`${d.drawingNumber} has no revision on file.`);
    return d;
  }

  private async openCycle(sql: Sql, revisionId: string, lock = true): Promise<CycleRow | null> {
    const rows = lock
      ? await sql<CycleRow[]>`SELECT * FROM drawing_review_cycles WHERE revision_id = ${revisionId} AND closed_at IS NULL FOR UPDATE`
      : await sql<CycleRow[]>`SELECT * FROM drawing_review_cycles WHERE revision_id = ${revisionId} AND closed_at IS NULL`;
    return rows[0] ?? null;
  }

  // The open cycle of a drawing's current revision, opening one when the revision has none and is not released
  // (e.g. a drawing whose cycle the backfill could not create).
  private async ensureCycle(sql: Sql, d: DrawingCtx): Promise<CycleRow> {
    let c = await this.openCycle(sql, d.revisionId!);
    if (!c) {
      if (d.m4ReleaseStatus === 'RELEASED') {
        throw new ConflictException(`${d.drawingNumber} Rev ${d.revisionNumber} is already released for construction. Reopen its engineering review first.`);
      }
      await sql`SELECT edar_open_cycle(${d.revisionId!}, 'upload')`;
      c = await this.openCycle(sql, d.revisionId!);
    }
    if (!c) throw new BadRequestException(`${d.drawingNumber} cannot enter engineering review (superseded or not a Site Drawing).`);
    return c;
  }

  private async event(sql: Sql, companyId: string, projectId: string, e: {
    drawingId?: string | null; revisionId?: string | null; cycleId?: string | null; commentId?: string | null; applicabilityId?: string | null;
    actorId?: string | null; action: string; from?: string | null; to?: string | null; detail?: Record<string, unknown>;
  }): Promise<void> {
    await sql`
      INSERT INTO drawing_review_events (company_id, project_id, drawing_id, revision_id, cycle_id, comment_id, applicability_id, actor_id, action, from_status, to_status, detail)
      VALUES (${companyId}, ${projectId}, ${e.drawingId ?? null}, ${e.revisionId ?? null}, ${e.cycleId ?? null}, ${e.commentId ?? null},
        ${e.applicabilityId ?? null}, ${e.actorId ?? null}, ${e.action}, ${e.from ?? null}, ${e.to ?? null}, ${e.detail ? sql.json(asJson(e.detail)) : null})`;
  }

  private async audit(sql: Sql, u: User, projectId: string, action: string, resourceType: string, resourceId: string, metadata: Record<string, unknown>): Promise<void> {
    await sql`
      INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, metadata, source)
      VALUES (${u.companyId}, ${projectId}, ${u.id}, ${action}, ${resourceType}, ${resourceId}, ${sql.json(asJson(metadata))}, 'api')`;
  }

  private async setCycleStatus(sql: Sql, c: CycleRow, status: M4ReleaseStatus, actorId: string | null, action: string, extra: Record<string, unknown> = {}): Promise<void> {
    if (c.status === status && !Object.keys(extra).length) return;
    await sql`UPDATE drawing_review_cycles SET status = ${status}, updated_at = now() WHERE id = ${c.id}`;
    await sql`UPDATE site_drawing_revisions SET m4_release_status = ${status} WHERE id = ${c.revisionId}`;
    await this.event(sql, c.companyId, c.projectId, { drawingId: c.drawingId, revisionId: c.revisionId, cycleId: c.id, actorId, action, from: c.status, to: status, detail: extra });
    c.status = status;
  }

  private async markDisposition(sql: Sql, c: CycleRow, userId: string): Promise<void> {
    // The reviewer named on the drawing is whoever is signed in and decides; nobody picks it from a list.
    await sql`UPDATE drawing_review_cycles SET responsible_reviewer_id = ${userId} WHERE id = ${c.id}`;
    if (c.firstDispositionAt) return;
    await sql`UPDATE drawing_review_cycles SET first_disposition_at = now(), first_disposition_by = ${userId} WHERE id = ${c.id} AND first_disposition_at IS NULL`;
    c.firstDispositionAt = new Date();
  }

  // Derives a cycle's status from its comment actions. A hold is only ever lifted explicitly.
  private async recompute(sql: Sql, cycleId: string, actorId: string | null): Promise<void> {
    const [c] = await sql<CycleRow[]>`SELECT * FROM drawing_review_cycles WHERE id = ${cycleId} FOR UPDATE`;
    if (!c || c.closedAt || c.status === 'ON_HOLD') return;
    const acts = await sql<{ status: EdarActionStatus }[]>`SELECT status FROM drawing_comment_applicability WHERE cycle_id = ${cycleId}`;
    if (acts.length === 0) return;
    const open = acts.filter((a) => !isEdarActionClosed(a.status));
    let next: M4ReleaseStatus;
    if (open.some((a) => a.status === 'ASSIGNED')) next = 'UNDER_RECTIFICATION';
    else if (open.some((a) => a.status === 'PENDING_VERIFICATION')) next = 'PENDING_VERIFICATION';
    else if (open.length > 0) next = c.status === 'PENDING_REVIEW' || c.status === 'REVIEW_REQUIRED' ? c.status : 'UNDER_REVIEW';
    else next = 'PENDING_VERIFICATION'; // every action closed: awaiting the final verification and release
    if (next !== c.status) await this.setCycleStatus(sql, c, next, actorId, 'cycle.status_derived');
  }

  // ── Step 1: Document Controller submission ───────────────────────────────
  async submit(u: User, projectId: string, input: EdarSubmitInput): Promise<{ submitted: number; drawingIds: string[]; commentRefs: string[] }> {
    await this.assertAccess(u, projectId);
    const ids = Array.from(new Set(input.drawingIds ?? []));
    if (ids.length === 0) throw new BadRequestException('Choose at least one drawing to submit for engineering review.');
    if (ids.length > MAX_DRAWINGS_PER_SUBMISSION) throw new BadRequestException(`Submit at most ${MAX_DRAWINGS_PER_SUBMISSION} drawings at once.`);
    const code = input.consultantCode;
    if (code !== 'A' && code !== 'B') throw new BadRequestException('Select the consultant status: A or B.');
    const status = EDAR_CODE_TO_STATUS[code];

    // The consultant status goes through the register's own status change (status history, change events, the same
    // notifications as before). The original PDF is untouched.
    for (const id of ids) {
      const d = await this.db.withTenant(u.companyId, (sql) => this.loadDrawing(sql, projectId, id));
      if (d.m4ReleaseStatus === 'RELEASED') {
        throw new ConflictException(`${d.drawingNumber} Rev ${d.revisionNumber} is already released for construction. Reopen its engineering review before submitting it again.`);
      }
      if (d.workflowStatus !== status && !(code === 'A' && d.workflowStatus === 'APPROVED_FOR_CONSTRUCTION')) {
        await this.drawings.setWorkflowStatus(u.companyId, projectId, id, d.revisionId!, status, u.id);
      }
    }

    const result = await this.db.withTenant(u.companyId, async (sql) => {
      const settings = await this.loadSettings(sql, projectId);
      const touched: { d: DrawingCtx; c: CycleRow }[] = [];
      for (const id of ids) {
        const d = await this.loadDrawing(sql, projectId, id);
        const c = await this.ensureCycle(sql, d);
        if (!c.submittedAt) {
          const now = new Date();
          const due = addSlaHours(now, settings.slaHours, settings);
          const reminder = addSlaHours(now, settings.reminderHours, settings);
          const escalation = addSlaHours(now, settings.escalationHours, settings);
          await sql`
            UPDATE drawing_review_cycles SET submitted_by = ${u.id}, submitted_at = ${now}, submission_note = ${input.note?.trim() || null},
              consultant_status = ${status}, sla_due_at = ${due}, reminder_due_at = ${reminder}, escalation_due_at = ${escalation},
              updated_at = now()
            WHERE id = ${c.id}`;
          c.submittedAt = now; c.slaDueAt = due;
        }
        await this.event(sql, u.companyId, projectId, { drawingId: id, revisionId: d.revisionId, cycleId: c.id, actorId: u.id, action: 'submitted', to: c.status, detail: { consultantCode: code, note: input.note ?? null } });
        await this.audit(sql, u, projectId, 'edar.submitted', 'site_drawing', id, { revisionId: d.revisionId, consultantCode: code });
        touched.push({ d, c });
      }
      const refs = await this.createComments(sql, u, projectId, input.comments ?? [], touched.map((t) => t.d), input.packageLabel, input.importBatchId);
      for (const t of touched) await this.recompute(sql, t.c.id, u.id);
      const [cyc] = await sql<{ responsibleReviewerId: string | null }[]>`SELECT responsible_reviewer_id FROM drawing_review_cycles WHERE id = ${touched[0].c.id}`;
      return { touched, refs, reviewerId: cyc?.responsibleReviewerId ?? null };
    });

    void this.notifySubmission(u, projectId, result.touched.map((t) => t.d), result.reviewerId).catch((err) => this.logger.warn(`EDAR submission notification failed: ${errorMessage(err)}`));
    return { submitted: result.touched.length, drawingIds: ids, commentRefs: result.refs };
  }

  // Registers comments once; package comments get one applicability row per affected drawing.
  private async createComments(sql: Sql, u: User, projectId: string, inputs: EdarCommentInput[], scopeDrawings: DrawingCtx[], packageLabel?: string, importBatchId?: string): Promise<string[]> {
    const refs: string[] = [];
    const byId = new Map(scopeDrawings.map((d) => [d.drawingId, d]));
    for (const raw of inputs) {
      const text = (raw.text ?? '').trim();
      if (!text) continue;
      if (text.length > 8000) throw new BadRequestException('A comment can be at most 8,000 characters.');
      let targets: DrawingCtx[];
      if (raw.scope === 'drawing') {
        const id = raw.drawingId ?? (scopeDrawings.length === 1 ? scopeDrawings[0].drawingId : undefined);
        if (!id) throw new BadRequestException('A drawing-level comment must name its drawing.');
        const d = byId.get(id) ?? await this.loadDrawing(sql, projectId, id);
        targets = [d];
      } else if (raw.scope === 'package') {
        const subset = raw.drawingIds?.length ? Array.from(new Set(raw.drawingIds)) : scopeDrawings.map((d) => d.drawingId);
        if (subset.length === 0) throw new BadRequestException('A package comment needs the drawings it applies to.');
        targets = [];
        for (const id of subset) targets.push(byId.get(id) ?? await this.loadDrawing(sql, projectId, id));
      } else {
        throw new BadRequestException('A comment applies to a drawing or to a package.');
      }
      const label = raw.scope === 'package' ? (raw.packageLabel?.trim() || packageLabel?.trim() || `Package of ${targets.length} drawings`) : null;
      const entire = raw.scope === 'package' && !raw.drawingIds?.length;
      const [{ n }] = await sql<{ n: number }[]>`SELECT edar_next_ref(${u.companyId}, ${projectId}, 'comment') AS n`;
      const ref = `CC-${String(n).padStart(4, '0')}`;
      const [c] = await sql<{ id: string }[]>`
        INSERT INTO drawing_comments (company_id, project_id, comment_ref, scope, package_label, import_batch_id, applies_to_entire_package,
          original_text, page_ref, location_ref, discipline, required_action, created_by)
        VALUES (${u.companyId}, ${projectId}, ${ref}, ${raw.scope}, ${label}, ${raw.importBatchId ?? importBatchId ?? null}, ${entire},
          ${text}, ${raw.pageRef?.trim() || null}, ${raw.locationRef?.trim() || null}, ${raw.discipline?.trim() || null}, ${raw.requiredAction?.trim() || null}, ${u.id})
        RETURNING id`;
      for (const d of targets) {
        const cyc = await this.ensureCycle(sql, d);
        await sql`
          INSERT INTO drawing_comment_applicability (company_id, project_id, comment_id, drawing_id, revision_id, cycle_id, responsible_discipline)
          VALUES (${u.companyId}, ${projectId}, ${c.id}, ${d.drawingId}, ${d.revisionId!}, ${cyc.id}, ${raw.discipline?.trim() || null})
          ON CONFLICT (comment_id, revision_id) DO NOTHING`;
        await this.event(sql, u.companyId, projectId, { drawingId: d.drawingId, revisionId: d.revisionId, cycleId: cyc.id, commentId: c.id, actorId: u.id, action: 'comment.registered', detail: { ref, scope: raw.scope } });
      }
      refs.push(ref);
    }
    return refs;
  }

  // Comments against drawings already in the register (no re-upload needed). DC or reviewer.
  async registerComments(u: User, projectId: string, comments: EdarCommentInput[], packageLabel?: string): Promise<{ commentRefs: string[] }> {
    await this.assertAccess(u, projectId);
    if (!comments?.length) throw new BadRequestException('Add at least one comment.');
    const refs = await this.db.withTenant(u.companyId, async (sql) => {
      const ids = new Set<string>();
      for (const c of comments) { if (c.drawingId) ids.add(c.drawingId); for (const id of c.drawingIds ?? []) ids.add(id); }
      const scope: DrawingCtx[] = [];
      for (const id of ids) {
        const d = await this.loadDrawing(sql, projectId, id);
        if (d.m4ReleaseStatus === 'RELEASED') throw new ConflictException(`${d.drawingNumber} is released for construction. Reopen its engineering review before adding comments.`);
        scope.push(d);
      }
      const refs = await this.createComments(sql, u, projectId, comments, scope, packageLabel);
      for (const d of scope) { const c = await this.openCycle(sql, d.revisionId!, false); if (c) await this.recompute(sql, c.id, u.id); }
      await this.audit(sql, u, projectId, 'edar.comments_registered', 'project', projectId, { refs });
      return refs;
    });
    return { commentRefs: refs };
  }

  // ── Step 3: reviewer decisions ───────────────────────────────────────────
  async startReview(u: User, projectId: string, drawingId: string): Promise<EdarDrawingReview> {
    await this.assertReviewer(u, projectId);
    await this.db.withTenant(u.companyId, async (sql) => {
      const d = await this.loadDrawing(sql, projectId, drawingId);
      const c = await this.ensureCycle(sql, d);
      if (c.status === 'PENDING_REVIEW' || c.status === 'REVIEW_REQUIRED') await this.setCycleStatus(sql, c, 'UNDER_REVIEW', u.id, 'review.started');
      await sql`UPDATE drawing_review_cycles SET responsible_reviewer_id = ${u.id} WHERE id = ${c.id}`;
    });
    return this.getDrawingReview(u, projectId, drawingId);
  }

  // Cover for an unavailable reviewer (Technical Manager / super admin only). Whoever then acts becomes the reviewer.
  async assignReviewer(u: User, projectId: string, drawingId: string, reviewerId: string): Promise<EdarDrawingReview> {
    if (!(EDAR_ASSIGN_REVIEWER_ROLES as readonly string[]).includes(u.companyRole)) {
      throw new ForbiddenException('Only the Technical Manager or a super admin can assign a reviewer.');
    }
    await this.assertAccess(u, projectId);
    const number = await this.db.withTenant(u.companyId, async (sql) => {
      const d = await this.loadDrawing(sql, projectId, drawingId);
      if (d.m4ReleaseStatus === 'RELEASED') throw new ConflictException('This revision is already released: its reviewer is the person who released it.');
      await this.assertReviewerUser(sql, u.companyId, projectId, reviewerId);
      const c = await this.ensureCycle(sql, d);
      await sql`UPDATE drawing_review_cycles SET responsible_reviewer_id = ${reviewerId}, updated_at = now() WHERE id = ${c.id}`;
      await this.event(sql, u.companyId, projectId, { drawingId, revisionId: d.revisionId, cycleId: c.id, actorId: u.id, action: 'reviewer.assigned', detail: { reviewerId } });
      await this.audit(sql, u, projectId, 'edar.reviewer_assigned', 'site_drawing', drawingId, { reviewerId });
      return d.drawingNumber;
    });
    void this.notifyUsers(u.companyId, projectId, [reviewerId], drawingId, 'edar_action_assigned', `You are assigned to review ${number}`, null, u.id).catch(() => undefined);
    return this.getDrawingReview(u, projectId, drawingId);
  }

  async hold(u: User, projectId: string, drawingId: string, reason: string, clarification?: string): Promise<EdarDrawingReview> {
    await this.assertReviewer(u, projectId);
    if (!reason?.trim()) throw new BadRequestException('Record why the drawing is on hold.');
    const submitter = await this.db.withTenant(u.companyId, async (sql) => {
      const d = await this.loadDrawing(sql, projectId, drawingId);
      const c = await this.ensureCycle(sql, d);
      await sql`UPDATE drawing_review_cycles SET hold_kind = 'engineering', hold_reason = ${reason.trim()}, hold_clarification = ${clarification?.trim() || null} WHERE id = ${c.id}`;
      await this.markDisposition(sql, c, u.id);
      await this.setCycleStatus(sql, c, 'ON_HOLD', u.id, 'review.on_hold', { reason, clarification: clarification ?? null });
      await this.audit(sql, u, projectId, 'edar.on_hold', 'site_drawing', drawingId, { reason, clarification });
      return c.submittedBy;
    });
    if (submitter) void this.notifyUsers(u.companyId, projectId, [submitter], drawingId, 'edar_on_hold', 'Drawing placed on hold by M4 Engineering', reason, u.id).catch(() => undefined);
    return this.getDrawingReview(u, projectId, drawingId);
  }

  async resume(u: User, projectId: string, drawingId: string, note?: string): Promise<EdarDrawingReview> {
    await this.assertReviewer(u, projectId);
    await this.db.withTenant(u.companyId, async (sql) => {
      const d = await this.loadDrawing(sql, projectId, drawingId);
      const c = await this.ensureCycle(sql, d);
      if (c.status !== 'ON_HOLD') throw new BadRequestException('This drawing is not on hold.');
      if (c.holdKind === 'consultant' || !isConsultantApproved(d.workflowStatus)) {
        throw new BadRequestException('This drawing waits for the consultant: it resumes automatically once the consultant status is A or B.');
      }
      await sql`UPDATE drawing_review_cycles SET hold_kind = NULL, hold_reason = NULL WHERE id = ${c.id}`;
      await this.setCycleStatus(sql, c, 'UNDER_REVIEW', u.id, 'review.resumed', { note: note ?? null });
      await this.recompute(sql, c.id, u.id);
      await this.audit(sql, u, projectId, 'edar.resumed', 'site_drawing', drawingId, { note });
    });
    return this.getDrawingReview(u, projectId, drawingId);
  }

  // Option B: assign (or reassign) actions to engineers. The SLA clock of the cycle is never reset.
  async assign(u: User, projectId: string, input: EdarAssignInput): Promise<{ assigned: number }> {
    await this.assertReviewer(u, projectId);
    const ids = Array.from(new Set(input.applicabilityIds ?? []));
    if (!ids.length) throw new BadRequestException('Choose the comment actions to assign.');
    const due = input.dueDate ? new Date(input.dueDate) : null;
    if (input.dueDate && Number.isNaN(due!.getTime())) throw new BadRequestException('The due date is not a valid date.');
    const drawingIds = await this.db.withTenant(u.companyId, async (sql) => {
      const [assignee] = await sql<{ companyRole: CompanyRole; isActive: boolean }[]>`SELECT company_role, is_active FROM users WHERE id = ${input.assignedTo} AND company_id = ${u.companyId}`;
      if (!assignee || !assignee.isActive || !canBeAssignedEdarByRole(assignee.companyRole)) throw new BadRequestException('Assign the action to an active member of the Engineering team.');
      if (!(await this.access.canAccessProject({ companyId: u.companyId, id: input.assignedTo, companyRole: assignee.companyRole }, projectId))) throw new BadRequestException('The engineer must be a member of this project.');
      const rows = await sql<{ id: string; status: EdarActionStatus; cycleId: string; drawingId: string; revisionId: string; assignedTo: string | null }[]>`
        SELECT id, status, cycle_id, drawing_id, revision_id, assigned_to FROM drawing_comment_applicability
        WHERE project_id = ${projectId} AND id = ANY(${ids}::uuid[]) FOR UPDATE`;
      if (rows.length !== ids.length) throw new NotFoundException('One or more comment actions were not found in this project.');
      for (const r of rows) {
        if (r.status !== 'OPEN' && r.status !== 'ASSIGNED') throw new BadRequestException(`An action that is ${r.status.toLowerCase().replace(/_/g, ' ')} cannot be (re)assigned.`);
        await sql`
          UPDATE drawing_comment_applicability SET status = 'ASSIGNED', assigned_to = ${input.assignedTo}, assigned_by = ${u.id}, assigned_at = now(),
            instructions = coalesce(${input.instructions?.trim() || null}, instructions), due_date = coalesce(${due}, due_date),
            requires_drawing_change = coalesce(${input.requiresDrawingChange ?? null}, requires_drawing_change),
            requires_external_approval = coalesce(${input.requiresExternalApproval ?? null}, requires_external_approval),
            external_approval_status = CASE WHEN coalesce(${input.requiresExternalApproval ?? null}, requires_external_approval) AND external_approval_status = 'NOT_REQUIRED' THEN 'PENDING'
                                            WHEN NOT coalesce(${input.requiresExternalApproval ?? null}, requires_external_approval) THEN 'NOT_REQUIRED' ELSE external_approval_status END,
            responsible_discipline = coalesce(${input.discipline?.trim() || null}, responsible_discipline), updated_at = now()
          WHERE id = ${r.id}`;
        const [c] = await sql<CycleRow[]>`SELECT * FROM drawing_review_cycles WHERE id = ${r.cycleId} FOR UPDATE`;
        if (c.closedAt) throw new BadRequestException('This review cycle is closed.');
        await this.markDisposition(sql, c, u.id);
        await this.event(sql, u.companyId, projectId, { drawingId: r.drawingId, revisionId: r.revisionId, cycleId: r.cycleId, applicabilityId: r.id, actorId: u.id,
          action: r.assignedTo && r.assignedTo !== input.assignedTo ? 'action.reassigned' : 'action.assigned', from: r.status, to: 'ASSIGNED', detail: { from: r.assignedTo, to: input.assignedTo, dueDate: input.dueDate ?? null } });
        await this.recompute(sql, r.cycleId, u.id);
      }
      await this.audit(sql, u, projectId, 'edar.actions_assigned', 'project', projectId, { applicabilityIds: ids, assignedTo: input.assignedTo });
      return Array.from(new Set(rows.map((r) => r.drawingId)));
    });
    void this.notifyUsers(u.companyId, projectId, [input.assignedTo], drawingIds[0], 'edar_action_assigned',
      `Engineering action assigned to you (${ids.length})`, input.instructions ?? null, u.id).catch(() => undefined);
    return { assigned: ids.length };
  }

  // Assigned engineer (or a reviewer) records a response; optionally submits it for verification.
  async respond(u: User, projectId: string, applicabilityId: string, responseText: string, submitForVerification: boolean): Promise<EdarAction> {
    await this.assertAccess(u, projectId);
    const notify = await this.db.withTenant(u.companyId, async (sql) => {
      const a = await this.loadAction(sql, projectId, applicabilityId, true);
      if (a.assignedTo !== u.id && !canReviewEdarByRole(u.companyRole)) throw new ForbiddenException('Only the assigned engineer or a reviewer can respond to this action.');
      if (a.status !== 'ASSIGNED') throw new BadRequestException('Only an assigned action can take a response.');
      const text = responseText?.trim();
      if (submitForVerification) {
        if (!text) throw new BadRequestException('Write the response before submitting it for verification.');
        if (a.requiresDrawingChange) {
          const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM drawing_review_evidence WHERE applicability_id = ${applicabilityId} AND kind = 'revised_drawing'`;
          if (!n) throw new BadRequestException('This action requires a drawing change: upload the revised engineering drawing first.');
        }
        await sql`
          UPDATE drawing_comment_applicability SET response_text = ${text}, status = 'PENDING_VERIFICATION', rectified_by = ${u.id},
            submitted_for_verification_at = now(), updated_at = now() WHERE id = ${applicabilityId}`;
      } else {
        await sql`UPDATE drawing_comment_applicability SET response_text = ${text ?? null}, updated_at = now() WHERE id = ${applicabilityId}`;
      }
      await this.event(sql, u.companyId, projectId, { drawingId: a.drawingId, revisionId: a.revisionId, cycleId: a.cycleId, applicabilityId, actorId: u.id,
        action: submitForVerification ? 'action.submitted_for_verification' : 'action.response_saved', from: a.status, to: submitForVerification ? 'PENDING_VERIFICATION' : a.status });
      await this.recompute(sql, a.cycleId, u.id);
      const [c] = await sql<{ responsibleReviewerId: string | null; assignedBy: string | null }[]>`
        SELECT c.responsible_reviewer_id, a.assigned_by FROM drawing_review_cycles c JOIN drawing_comment_applicability a ON a.cycle_id = c.id WHERE a.id = ${applicabilityId}`;
      return submitForVerification ? { drawingId: a.drawingId, to: [c?.responsibleReviewerId, c?.assignedBy].filter((x): x is string => Boolean(x) && x !== u.id) } : null;
    });
    if (notify?.to.length) void this.notifyUsers(u.companyId, projectId, notify.to, notify.drawingId, 'edar_verification_requested', 'Engineering action ready for verification', null, u.id).catch(() => undefined);
    return this.db.withTenant(u.companyId, (sql) => this.loadAction(sql, projectId, applicabilityId, false));
  }

  // Step 5: independent verification. The person who rectified the action can never verify it.
  async verify(u: User, projectId: string, applicabilityId: string, decision: 'accept' | 'return', note?: string): Promise<EdarAction> {
    await this.assertReviewer(u, projectId);
    const returned = await this.db.withTenant(u.companyId, async (sql) => {
      const a = await this.loadAction(sql, projectId, applicabilityId, true);
      if (a.status !== 'PENDING_VERIFICATION') throw new BadRequestException('Only an action submitted for verification can be verified.');
      if (a.rectifiedBy === u.id) throw new ForbiddenException('You rectified this action, so you cannot be its verifier. Ask another reviewer.');
      if (decision === 'accept') {
        if (a.requiresExternalApproval && a.externalApprovalStatus !== 'OBTAINED') {
          throw new BadRequestException('This change needs consultant/designer approval. Record the external approval before verifying: internal approval cannot replace it.');
        }
        await sql`UPDATE drawing_comment_applicability SET status = 'VERIFIED', verified_by = ${u.id}, verified_at = now(), verification_note = ${note?.trim() || null}, updated_at = now() WHERE id = ${applicabilityId}`;
      } else {
        if (!note?.trim()) throw new BadRequestException('Say why the action is returned.');
        await sql`UPDATE drawing_comment_applicability SET status = 'ASSIGNED', verification_note = ${note.trim()}, submitted_for_verification_at = NULL, updated_at = now() WHERE id = ${applicabilityId}`;
      }
      await this.event(sql, u.companyId, projectId, { drawingId: a.drawingId, revisionId: a.revisionId, cycleId: a.cycleId, applicabilityId, actorId: u.id,
        action: decision === 'accept' ? 'action.verified' : 'action.returned', from: a.status, to: decision === 'accept' ? 'VERIFIED' : 'ASSIGNED', detail: { note: note ?? null } });
      await this.audit(sql, u, projectId, decision === 'accept' ? 'edar.action_verified' : 'edar.action_returned', 'site_drawing', a.drawingId, { applicabilityId, note });
      await this.recompute(sql, a.cycleId, u.id);
      return decision === 'return' && a.assignedTo ? { to: a.assignedTo, drawingId: a.drawingId } : null;
    });
    if (returned) void this.notifyUsers(u.companyId, projectId, [returned.to], returned.drawingId, 'edar_action_returned', 'Engineering action returned for more work', note ?? null, u.id).catch(() => undefined);
    return this.db.withTenant(u.companyId, (sql) => this.loadAction(sql, projectId, applicabilityId, false));
  }

  // A comment that needs no drawing change closes with a documented engineering justification.
  async closeNoChange(u: User, projectId: string, applicabilityId: string, justification: string): Promise<EdarAction> {
    await this.assertReviewer(u, projectId);
    if (!justification?.trim()) throw new BadRequestException('Write the engineering justification for closing without a drawing change.');
    await this.db.withTenant(u.companyId, async (sql) => {
      const a = await this.loadAction(sql, projectId, applicabilityId, true);
      if (isEdarActionClosed(a.status)) throw new BadRequestException('This action is already closed.');
      if (a.rectifiedBy === u.id) throw new ForbiddenException('You responded to this action, so another reviewer must close it.');
      if (a.requiresExternalApproval && a.externalApprovalStatus !== 'OBTAINED') throw new BadRequestException('Record the required external approval first.');
      await sql`UPDATE drawing_comment_applicability SET status = 'CLOSED_NO_CHANGE', justification = ${justification.trim()}, verified_by = ${u.id}, verified_at = now(), updated_at = now() WHERE id = ${applicabilityId}`;
      const [c] = await sql<CycleRow[]>`SELECT * FROM drawing_review_cycles WHERE id = ${a.cycleId} FOR UPDATE`;
      await this.markDisposition(sql, c, u.id);
      await this.event(sql, u.companyId, projectId, { drawingId: a.drawingId, revisionId: a.revisionId, cycleId: a.cycleId, applicabilityId, actorId: u.id, action: 'action.closed_no_change', from: a.status, to: 'CLOSED_NO_CHANGE', detail: { justification } });
      await this.audit(sql, u, projectId, 'edar.action_closed_no_change', 'site_drawing', a.drawingId, { applicabilityId });
      await this.recompute(sql, a.cycleId, u.id);
    });
    return this.db.withTenant(u.companyId, (sql) => this.loadAction(sql, projectId, applicabilityId, false));
  }

  // Tracks a contractual consultant/designer approval of an engineering change. Internal approval never replaces it.
  async setExternalApproval(u: User, projectId: string, applicabilityId: string, status: 'PENDING' | 'OBTAINED' | 'NOT_REQUIRED', ref?: string): Promise<EdarAction> {
    await this.assertAccess(u, projectId);
    await this.db.withTenant(u.companyId, async (sql) => {
      const a = await this.loadAction(sql, projectId, applicabilityId, true);
      if (a.assignedTo !== u.id && !canReviewEdarByRole(u.companyRole)) throw new ForbiddenException('Only the assigned engineer or a reviewer can record the external approval.');
      if (status === 'NOT_REQUIRED' && !canReviewEdarByRole(u.companyRole)) throw new ForbiddenException('Only a reviewer can decide that no external approval is needed.');
      if (status === 'OBTAINED' && !ref?.trim()) throw new BadRequestException('Give the reference of the consultant/designer approval (transmittal, letter or RFI).');
      await sql`UPDATE drawing_comment_applicability SET requires_external_approval = ${status !== 'NOT_REQUIRED'}, external_approval_status = ${status},
        external_approval_ref = ${ref?.trim() || null}, updated_at = now() WHERE id = ${applicabilityId}`;
      await this.event(sql, u.companyId, projectId, { drawingId: a.drawingId, revisionId: a.revisionId, cycleId: a.cycleId, applicabilityId, actorId: u.id, action: 'action.external_approval', detail: { status, ref: ref ?? null } });
    });
    return this.db.withTenant(u.companyId, (sql) => this.loadAction(sql, projectId, applicabilityId, false));
  }

  // ── Evidence ─────────────────────────────────────────────────────────────
  async getEvidenceUploadUrl(u: User, projectId: string, applicabilityId: string, filename: string): Promise<{ uploadUrl: string; storageKey: string }> {
    await this.assertAccess(u, projectId);
    await this.db.withTenant(u.companyId, async (sql) => {
      const a = await this.loadAction(sql, projectId, applicabilityId, false);
      if (a.assignedTo !== u.id && !canReviewEdarByRole(u.companyRole)) throw new ForbiddenException('Only the assigned engineer or a reviewer can attach evidence.');
    });
    const ext = fileExtensionOf(filename);
    const types: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', dwg: 'application/acad', dxf: 'application/dxf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    if (!types[ext]) throw new BadRequestException('Evidence can be PDF, PNG, JPG, DWG, DXF, Word or Excel.');
    const storageKey = this.storage.generateKey(u.companyId, projectId, 'edar-evidence', filename);
    const { uploadUrl } = await this.storage.getUploadUrl(storageKey, types[ext], 200 * 1024 * 1024);
    return { uploadUrl, storageKey };
  }

  async attachEvidence(u: User, projectId: string, applicabilityId: string, input: { storageKey: string; filename: string; kind: 'revised_drawing' | 'supporting' }): Promise<EdarAction> {
    await this.assertAccess(u, projectId);
    assertStorageKeyOwnedBy(input.storageKey, u.companyId, projectId, ['edar-evidence']);
    if (input.kind !== 'revised_drawing' && input.kind !== 'supporting') throw new BadRequestException('Evidence is a revised drawing or supporting evidence.');
    const size = await this.storage.getObjectSize(input.storageKey);
    if (size === null) throw new BadRequestException('The file was not uploaded.');
    await this.db.withTenant(u.companyId, async (sql) => {
      const a = await this.loadAction(sql, projectId, applicabilityId, true);
      if (a.assignedTo !== u.id && !canReviewEdarByRole(u.companyRole)) throw new ForbiddenException('Only the assigned engineer or a reviewer can attach evidence.');
      if (isEdarActionClosed(a.status)) throw new BadRequestException('This action is closed.');
      await sql`
        INSERT INTO drawing_review_evidence (company_id, project_id, applicability_id, kind, storage_key, original_filename, file_size_bytes, uploaded_by)
        VALUES (${u.companyId}, ${projectId}, ${applicabilityId}, ${input.kind}, ${input.storageKey}, ${input.filename.slice(0, 500)}, ${size}, ${u.id})`;
      await this.event(sql, u.companyId, projectId, { drawingId: a.drawingId, revisionId: a.revisionId, cycleId: a.cycleId, applicabilityId, actorId: u.id, action: 'action.evidence_added', detail: { kind: input.kind, filename: input.filename } });
    });
    return this.db.withTenant(u.companyId, (sql) => this.loadAction(sql, projectId, applicabilityId, false));
  }

  async getEvidenceUrl(u: User, projectId: string, evidenceId: string): Promise<{ url: string; expiresInSeconds: number }> {
    await this.assertAccess(u, projectId);
    if (!canViewUnreleasedOriginalByRole(u.companyRole)) {
      throw new ForbiddenException('Engineering evidence is available to the Engineering team only.');
    }
    const [e] = await this.db.withTenant(u.companyId, (sql) => sql<{ storageKey: string }[]>`SELECT storage_key FROM drawing_review_evidence WHERE id = ${evidenceId} AND project_id = ${projectId}`);
    if (!e) throw new NotFoundException('Evidence not found.');
    return { url: await this.storage.getReadUrl(e.storageKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision };
  }

  // ── Step 6: the M4 Engineering Release ───────────────────────────────────
  async release(u: User, projectId: string, drawingId: string, note?: string): Promise<EdarDrawingReview> {
    await this.assertReviewer(u, projectId);
    const submitter = await this.db.withTenant(u.companyId, async (sql) => {
      const d = await this.loadDrawing(sql, projectId, drawingId);
      if (d.isSuperseded) throw new BadRequestException('A superseded revision cannot be released.');
      if (!isConsultantApproved(d.workflowStatus)) throw new BadRequestException(`${d.drawingNumber} is not consultant-approved (Code A or B), so it cannot be released.`);
      const c = await this.openCycle(sql, d.revisionId!);
      if (!c) throw new ConflictException(d.m4ReleaseStatus === 'RELEASED' ? 'This revision is already released for construction.' : 'This drawing has no open engineering review.');
      if (c.status === 'ON_HOLD') throw new BadRequestException('Resume the review before releasing: the drawing is on hold.');
      const acts = await sql<{ id: string; status: EdarActionStatus; commentRef: string; verifiedByName: string | null; justification: string | null; rectifiedBy: string | null; verifiedBy: string | null; requiresExternalApproval: boolean; externalApprovalStatus: string }[]>`
        SELECT a.id, a.status, c.comment_ref, a.justification, a.rectified_by, a.verified_by, a.requires_external_approval, a.external_approval_status,
          NULLIF(btrim(concat_ws(' ', v.first_name, v.last_name)), '') AS verified_by_name
        FROM drawing_comment_applicability a JOIN drawing_comments c ON c.id = a.comment_id LEFT JOIN users v ON v.id = a.verified_by
        WHERE a.cycle_id = ${c.id} AND a.revision_id = ${d.revisionId!} ORDER BY c.comment_ref`;
      const open = acts.filter((a) => a.status !== 'VERIFIED' && a.status !== 'CLOSED_NO_CHANGE');
      if (open.length) throw new BadRequestException(`${open.length} comment action(s) are still open (${open.map((a) => a.commentRef).join(', ')}). Every mandatory action must be resolved and verified before release.`);
      if (acts.some((a) => a.requiresExternalApproval && a.externalApprovalStatus !== 'OBTAINED')) throw new BadRequestException('A required consultant/designer approval is still missing.');
      if (acts.some((a) => a.rectifiedBy && a.verifiedBy === a.rectifiedBy)) throw new ForbiddenException('An action was verified by the person who rectified it.');
      const [me] = await sql<{ name: string | null }[]>`SELECT NULLIF(btrim(concat_ws(' ', first_name, last_name)), '') AS name FROM users WHERE id = ${u.id}`;
      const [{ n }] = await sql<{ n: number }[]>`SELECT edar_next_ref(${u.companyId}, ${projectId}, 'release') AS n`;
      const ref = `M4-ER-${String(n).padStart(5, '0')}`;
      await sql`
        INSERT INTO drawing_release_records (company_id, project_id, drawing_id, revision_id, cycle_id, release_ref, drawing_number, revision_number,
          consultant_status, reviewer_id, reviewer_name, authorized_by, authorized_role, release_mode, verification_summary, note)
        VALUES (${u.companyId}, ${projectId}, ${drawingId}, ${d.revisionId!}, ${c.id}, ${ref}, ${d.drawingNumber}, ${d.revisionNumber!},
          ${d.workflowStatus!}, ${u.id}, ${me?.name ?? 'M4 Engineering'}, ${u.id}, ${u.companyRole}, ${acts.length ? 'after_actions' : 'direct'},
          ${sql.json(asJson(acts.map((a) => ({ commentRef: a.commentRef, status: a.status, verifiedBy: a.verifiedByName, justification: a.justification }))))},
          ${note?.trim() || null})`;
      await this.markDisposition(sql, c, u.id);
      await sql`UPDATE drawing_review_cycles SET status = 'RELEASED', closed_at = now(), closed_reason = 'released', updated_at = now() WHERE id = ${c.id}`;
      await sql`UPDATE site_drawing_revisions SET m4_release_status = 'RELEASED' WHERE id = ${d.revisionId!}`; // the guard trigger checks the record
      await this.event(sql, u.companyId, projectId, { drawingId, revisionId: d.revisionId, cycleId: c.id, actorId: u.id, action: 'released', from: c.status, to: 'RELEASED', detail: { ref, mode: acts.length ? 'after_actions' : 'direct', note: note ?? null } });
      await this.audit(sql, u, projectId, 'edar.released', 'site_drawing', drawingId, { revisionId: d.revisionId, releaseRef: ref });
      return { submitter: c.submittedBy, number: d.drawingNumber, ref };
    });
    if (submitter.submitter && submitter.submitter !== u.id) {
      void this.notifyUsers(u.companyId, projectId, [submitter.submitter], drawingId, 'edar_released', `${submitter.number} released for construction (${submitter.ref})`, null, u.id).catch(() => undefined);
    }
    return this.getDrawingReview(u, projectId, drawingId);
  }

  // A released revision taken back into review (e.g. a late consultant comment). The release is invalidated, never deleted.
  async reopen(u: User, projectId: string, drawingId: string, reason: string): Promise<EdarDrawingReview> {
    await this.assertReviewer(u, projectId);
    if (!reason?.trim()) throw new BadRequestException('Record why the release is withdrawn.');
    await this.db.withTenant(u.companyId, async (sql) => {
      const d = await this.loadDrawing(sql, projectId, drawingId);
      if (d.m4ReleaseStatus !== 'RELEASED') throw new BadRequestException('Only a released drawing can be reopened.');
      await sql`UPDATE drawing_release_records SET invalidated_at = now(), invalidated_reason = ${`Release withdrawn: ${reason.trim()}`} WHERE revision_id = ${d.revisionId!} AND invalidated_at IS NULL`;
      await sql`SELECT edar_open_cycle(${d.revisionId!}, 'reopened')`;
      const c = await this.openCycle(sql, d.revisionId!);
      await this.event(sql, u.companyId, projectId, { drawingId, revisionId: d.revisionId, cycleId: c?.id ?? null, actorId: u.id, action: 'release.withdrawn', from: 'RELEASED', to: c?.status ?? null, detail: { reason } });
      await this.audit(sql, u, projectId, 'edar.release_withdrawn', 'site_drawing', drawingId, { reason });
    });
    return this.getDrawingReview(u, projectId, drawingId);
  }

  // ── Reads ────────────────────────────────────────────────────────────────
  private async loadAction(sql: Sql, projectId: string, id: string, lock: boolean): Promise<EdarAction & { cycleId: string }> {
    const rows = await this.loadActions(sql, projectId, { ids: [id] }, lock);
    if (!rows[0]) throw new NotFoundException('Comment action not found in this project.');
    return rows[0];
  }

  private async loadActions(sql: Sql, projectId: string, by: { ids?: string[]; commentIds?: string[] }, lock = false): Promise<EdarAction[]> {
    if (lock && by.ids) await sql`SELECT id FROM drawing_comment_applicability WHERE id = ANY(${by.ids}::uuid[]) FOR UPDATE`;
    const name = (alias: string) => sql.unsafe(`NULLIF(btrim(concat_ws(' ', ${alias}.first_name, ${alias}.last_name)), '')`);
    const rows = await sql<(Omit<EdarAction, 'evidence'> & { assignedAt: Date | null; submittedForVerificationAt: Date | null; verifiedAt: Date | null; dueDate: Date | string | null })[]>`
      SELECT a.id, a.comment_id, a.drawing_id, d.drawing_number, a.revision_id, r.revision_number, a.cycle_id, a.status, a.responsible_discipline,
        a.assigned_to, ${name('ua')} AS assigned_to_name, ${name('ub')} AS assigned_by_name, a.assigned_at, a.instructions, a.due_date,
        a.requires_drawing_change, a.requires_external_approval, a.external_approval_status, a.external_approval_ref, a.response_text,
        a.justification, a.rectified_by, ${name('ur')} AS rectified_by_name, a.submitted_for_verification_at, ${name('uv')} AS verified_by_name,
        a.verified_at, a.verification_note
      FROM drawing_comment_applicability a
      JOIN site_drawings d ON d.id = a.drawing_id JOIN site_drawing_revisions r ON r.id = a.revision_id
      LEFT JOIN users ua ON ua.id = a.assigned_to LEFT JOIN users ub ON ub.id = a.assigned_by
      LEFT JOIN users ur ON ur.id = a.rectified_by LEFT JOIN users uv ON uv.id = a.verified_by
      WHERE a.project_id = ${projectId}
        AND (${by.ids ?? null}::uuid[] IS NULL OR a.id = ANY(${by.ids ?? null}::uuid[]))
        AND (${by.commentIds ?? null}::uuid[] IS NULL OR a.comment_id = ANY(${by.commentIds ?? null}::uuid[]))
      ORDER BY d.drawing_number`;
    const ids = rows.map((r) => r.id);
    const ev = ids.length ? await sql<(EdarEvidence & { applicabilityId: string; createdAt: Date })[]>`
      SELECT e.id, e.applicability_id, e.kind, e.original_filename, e.file_size_bytes, ${name('u')} AS uploaded_by_name, e.created_at
      FROM drawing_review_evidence e LEFT JOIN users u ON u.id = e.uploaded_by WHERE e.applicability_id = ANY(${ids}::uuid[]) ORDER BY e.created_at` : [];
    return rows.map((r) => ({
      ...r,
      assignedAt: iso(r.assignedAt), submittedForVerificationAt: iso(r.submittedForVerificationAt), verifiedAt: iso(r.verifiedAt),
      dueDate: r.dueDate ? (typeof r.dueDate === 'string' ? r.dueDate : new Date(r.dueDate).toISOString().slice(0, 10)) : null,
      evidence: ev.filter((e) => e.applicabilityId === r.id).map((e) => ({ id: e.id, kind: e.kind, originalFilename: e.originalFilename, fileSizeBytes: e.fileSizeBytes != null ? Number(e.fileSizeBytes) : null, uploadedByName: e.uploadedByName, createdAt: iso(e.createdAt)! })),
    }));
  }

  async getDrawingReview(u: User, projectId: string, drawingId: string): Promise<EdarDrawingReview> {
    await this.assertAccess(u, projectId);
    return this.db.withTenant(u.companyId, async (sql) => {
      const [dr] = await sql<{ id: string; documentCategory: string; currentRevisionId: string | null; m4ReleaseStatus: M4ReleaseStatus | null }[]>`
        SELECT d.id, d.document_category, d.current_revision_id, r.m4_release_status FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
        WHERE d.id = ${drawingId} AND d.project_id = ${projectId}`;
      if (!dr) throw new NotFoundException('Drawing not found in this project.');
      const settings = await this.loadSettings(sql, projectId);
      const name = (alias: string) => sql.unsafe(`NULLIF(btrim(concat_ws(' ', ${alias}.first_name, ${alias}.last_name)), '')`);
      const [cyc] = dr.currentRevisionId ? await sql<(CycleRow & { submittedByName: string | null; reviewerName: string | null; reviewerUserId: string | null })[]>`
        SELECT c.*, ${name('us')} AS submitted_by_name, ${name('ur')} AS reviewer_name, ur.id AS reviewer_user_id FROM drawing_review_cycles c
        LEFT JOIN users us ON us.id = c.submitted_by LEFT JOIN users ur ON ur.id = ${sql.unsafe(REVIEWER_SQL)}
        WHERE c.revision_id = ${dr.currentRevisionId} ORDER BY (c.closed_at IS NULL) DESC, c.created_at DESC LIMIT 1` : [];
      const commentRows = await sql<{ id: string; commentRef: string; scope: 'drawing' | 'package'; packageLabel: string | null; appliesToEntirePackage: boolean; originalText: string; pageRef: string | null; locationRef: string | null; discipline: string | null; requiredAction: string | null; createdByName: string | null; createdAt: Date }[]>`
        SELECT c.id, c.comment_ref, c.scope, c.package_label, c.applies_to_entire_package, c.original_text, c.page_ref, c.location_ref, c.discipline,
          c.required_action, ${name('u')} AS created_by_name, c.created_at
        FROM drawing_comments c LEFT JOIN users u ON u.id = c.created_by
        WHERE c.project_id = ${projectId} AND EXISTS (SELECT 1 FROM drawing_comment_applicability a WHERE a.comment_id = c.id AND a.drawing_id = ${drawingId})
        ORDER BY c.created_at DESC`;
      const actions = commentRows.length ? await this.loadActions(sql, projectId, { commentIds: commentRows.map((c) => c.id) }) : [];
      const comments: EdarComment[] = commentRows.map((c) => {
        const all = actions.filter((a) => a.commentId === c.id);
        const relevant = all.filter((a) => a.status !== 'SUPERSEDED');
        const closed = relevant.filter((a) => isEdarActionClosed(a.status)).length;
        return { ...c, createdAt: iso(c.createdAt)!, affectedCount: relevant.length, closedCount: closed, resolved: relevant.length > 0 && closed === relevant.length, actions: all };
      });
      const releases = (await sql<(Omit<EdarReleaseRecord, 'releasedAt' | 'invalidatedAt'> & { releasedAt: Date; invalidatedAt: Date | null })[]>`
        SELECT id, release_ref, drawing_id, revision_id, drawing_number, revision_number, consultant_status, reviewer_name, authorized_role,
          release_mode, verification_summary, note, released_at, invalidated_at, invalidated_reason
        FROM drawing_release_records WHERE drawing_id = ${drawingId} ORDER BY released_at DESC`).map((r) => ({ ...r, releasedAt: iso(r.releasedAt)!, invalidatedAt: iso(r.invalidatedAt) }));
      const events = (await sql<(EdarEvent & { createdAt: Date })[]>`
        SELECT e.id::text AS id, e.action, e.from_status, e.to_status, ${name('u')} AS actor_name, e.detail, r.revision_number, e.created_at
        FROM drawing_review_events e LEFT JOIN users u ON u.id = e.actor_id LEFT JOIN site_drawing_revisions r ON r.id = e.revision_id
        WHERE e.drawing_id = ${drawingId} ORDER BY e.created_at DESC, e.id DESC LIMIT 200`).map((e) => ({ ...e, createdAt: iso(e.createdAt)! }));
      const cycle: EdarCycle | null = cyc ? {
        id: cyc.id, drawingId: cyc.drawingId, revisionId: cyc.revisionId, status: cyc.status, origin: cyc.origin, holdKind: cyc.holdKind,
        holdReason: cyc.holdReason, holdClarification: cyc.holdClarification, consultantStatus: cyc.consultantStatus, submittedBy: cyc.submittedBy,
        submittedByName: cyc.submittedByName, submittedAt: iso(cyc.submittedAt), submissionNote: cyc.submissionNote, slaDueAt: iso(cyc.slaDueAt),
        firstDispositionAt: iso(cyc.firstDispositionAt), responsibleReviewerId: cyc.reviewerUserId, responsibleReviewerName: cyc.reviewerName,
        closedAt: iso(cyc.closedAt), closedReason: cyc.closedReason, createdAt: iso(cyc.createdAt)!,
      } : null;
      return {
        drawingId, documentCategory: dr.documentCategory as EdarDrawingReview['documentCategory'], currentRevisionId: dr.currentRevisionId,
        m4ReleaseStatus: dr.m4ReleaseStatus, cycle, comments, releases, events,
        activeRelease: releases.find((r) => r.revisionId === dr.currentRevisionId && !r.invalidatedAt) ?? null,
        canReview: canReviewEdarByRole(u.companyRole), canSubmit: true,
        canAssignReviewer: (EDAR_ASSIGN_REVIEWER_ROLES as readonly string[]).includes(u.companyRole), settings,
      };
    });
  }

  async dashboard(u: User, projectId: string): Promise<EdarDashboard> {
    await this.assertAccess(u, projectId);
    return this.db.withTenant(u.companyId, async (sql) => {
      const [s] = await sql<Record<string, number>[]>`
        SELECT
          count(*) FILTER (WHERE r.m4_release_status IN ('PENDING_REVIEW', 'REVIEW_REQUIRED'))::int AS pending_review,
          count(*) FILTER (WHERE r.m4_release_status = 'UNDER_REVIEW')::int AS under_review,
          count(*) FILTER (WHERE r.m4_release_status = 'UNDER_RECTIFICATION')::int AS under_rectification,
          count(*) FILTER (WHERE r.m4_release_status = 'PENDING_VERIFICATION')::int AS pending_verification,
          count(*) FILTER (WHERE r.m4_release_status = 'ON_HOLD')::int AS on_hold,
          count(*) FILTER (WHERE r.m4_release_status = 'RELEASED')::int AS released,
          count(*) FILTER (WHERE r.m4_release_status = 'REVIEW_REQUIRED')::int AS review_required
        FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id
        WHERE d.project_id = ${projectId} AND d.document_category = 'SITE_DRAWING'`;
      const [o] = await sql<{ overdue: number; notSubmitted: number }[]>`
        SELECT count(*) FILTER (WHERE c.sla_due_at < now() AND c.first_disposition_at IS NULL)::int AS overdue,
               count(*) FILTER (WHERE c.submitted_at IS NULL AND c.status <> 'ON_HOLD')::int AS not_submitted
        FROM drawing_review_cycles c WHERE c.project_id = ${projectId} AND c.closed_at IS NULL`;
      const [a] = await sql<{ open: number }[]>`SELECT count(*)::int AS open FROM drawing_comment_applicability WHERE project_id = ${projectId} AND status IN ('OPEN', 'ASSIGNED')`;
      const disc = await sql<{ discipline: string; openActions: number }[]>`
        SELECT coalesce(nullif(a.responsible_discipline, ''), nullif(d.discipline, ''), 'Unassigned') AS discipline, count(*)::int AS open_actions
        FROM drawing_comment_applicability a JOIN site_drawings d ON d.id = a.drawing_id
        WHERE a.project_id = ${projectId} AND a.status IN ('OPEN', 'ASSIGNED', 'PENDING_VERIFICATION') GROUP BY 1 ORDER BY 2 DESC, 1`;
      const overdueItems = await sql<{ drawingId: string; drawingNumber: string; revisionNumber: string; slaDueAt: Date; reviewerName: string | null }[]>`
        SELECT c.drawing_id, d.drawing_number, r.revision_number, c.sla_due_at, NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), '') AS reviewer_name
        FROM drawing_review_cycles c JOIN site_drawings d ON d.id = c.drawing_id JOIN site_drawing_revisions r ON r.id = c.revision_id LEFT JOIN users u ON u.id = ${sql.unsafe(REVIEWER_SQL)}
        WHERE c.project_id = ${projectId} AND c.closed_at IS NULL AND c.sla_due_at < now() AND c.first_disposition_at IS NULL ORDER BY c.sla_due_at LIMIT 20`;
      const mine = await sql<{ applicabilityId: string; drawingId: string; drawingNumber: string; commentRef: string; status: EdarActionStatus; dueDate: Date | null }[]>`
        SELECT a.id AS applicability_id, a.drawing_id, d.drawing_number, c.comment_ref, a.status, a.due_date
        FROM drawing_comment_applicability a JOIN drawing_comments c ON c.id = a.comment_id JOIN site_drawings d ON d.id = a.drawing_id
        WHERE a.project_id = ${projectId} AND a.assigned_to = ${u.id} AND a.status = 'ASSIGNED' ORDER BY a.due_date NULLS LAST LIMIT 20`;
      return {
        pendingReview: s.pendingReview, underReview: s.underReview, underRectification: s.underRectification, pendingVerification: s.pendingVerification,
        onHold: s.onHold, released: s.released, reviewRequired: s.reviewRequired, overdue: o.overdue, notSubmitted: o.notSubmitted, openActions: a.open,
        byDiscipline: disc,
        overdueItems: overdueItems.map((x) => ({ ...x, slaDueAt: iso(x.slaDueAt)! })),
        myActions: mine.map((x) => ({ ...x, dueDate: x.dueDate ? new Date(x.dueDate).toISOString().slice(0, 10) : null })),
      };
    });
  }

  // Migration validation / reconciliation: every current Site Drawing of the company's projects, by release status.
  async reconciliation(u: User): Promise<{ projects: { projectId: string; projectName: string; currentSiteDrawings: number; byStatus: Record<string, number>; withoutStatus: number; activeReleases: number; releasesWithoutRecord: number }[] }> {
    if (!canManageEdar(u)) {
      throw new ForbiddenException('Only administrators and engineering reviewers can read the release reconciliation.');
    }
    const rows = await this.db.withTenant(u.companyId, (sql) => sql<{ projectId: string; projectName: string; status: string | null; n: number; activeReleases: number; orphan: number }[]>`
      SELECT p.id AS project_id, p.name AS project_name, r.m4_release_status AS status, count(*)::int AS n,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM drawing_release_records rr WHERE rr.revision_id = r.id AND rr.invalidated_at IS NULL))::int AS active_releases,
        count(*) FILTER (WHERE r.m4_release_status = 'RELEASED' AND NOT EXISTS (SELECT 1 FROM drawing_release_records rr WHERE rr.revision_id = r.id AND rr.invalidated_at IS NULL))::int AS orphan
      FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id JOIN projects p ON p.id = d.project_id
      WHERE d.document_category = 'SITE_DRAWING' AND NOT r.is_superseded AND d.company_id = ${u.companyId}
      GROUP BY 1, 2, 3 ORDER BY 2`);
    const by = new Map<string, { projectId: string; projectName: string; currentSiteDrawings: number; byStatus: Record<string, number>; withoutStatus: number; activeReleases: number; releasesWithoutRecord: number }>();
    for (const r of rows) {
      const p = by.get(r.projectId) ?? { projectId: r.projectId, projectName: r.projectName, currentSiteDrawings: 0, byStatus: {}, withoutStatus: 0, activeReleases: 0, releasesWithoutRecord: 0 };
      p.currentSiteDrawings += r.n; p.activeReleases += r.activeReleases; p.releasesWithoutRecord += r.orphan;
      if (r.status) p.byStatus[r.status] = r.n; else p.withoutStatus += r.n;
      by.set(r.projectId, p);
    }
    return { projects: [...by.values()] };
  }

  // People the review screens offer: responsible reviewers and engineers an action can be assigned to (project members).
  async people(u: User, projectId: string): Promise<{ reviewers: { id: string; name: string; companyRole: CompanyRole }[]; engineers: { id: string; name: string; companyRole: CompanyRole }[] }> {
    await this.assertAccess(u, projectId);
    const rows = await this.db.withTenant(u.companyId, (sql) => sql<{ id: string; name: string | null; email: string; companyRole: CompanyRole }[]>`
      SELECT id, NULLIF(btrim(concat_ws(' ', first_name, last_name)), '') AS name, email, company_role FROM users
      WHERE company_id = ${u.companyId} AND is_active ORDER BY first_name, last_name`);
    const out = { reviewers: [] as { id: string; name: string; companyRole: CompanyRole }[], engineers: [] as { id: string; name: string; companyRole: CompanyRole }[] };
    for (const r of rows) {
      const assignable = canBeAssignedEdarByRole(r.companyRole);
      if (!assignable) continue;
      if (!(await this.access.canAccessProject({ companyId: u.companyId, id: r.id, companyRole: r.companyRole }, projectId))) continue;
      const p = { id: r.id, name: r.name ?? r.email, companyRole: r.companyRole };
      out.engineers.push(p);
      if (canReviewEdarByRole(r.companyRole)) out.reviewers.push(p);
    }
    return out;
  }

  // ── Notifications ────────────────────────────────────────────────────────
  // Active users of the company holding one of `roles` who can open this project.
  async projectUsersWithRoles(companyId: string, projectId: string, roles: readonly CompanyRole[]): Promise<string[]> {
    const users = await this.db.withTenant(companyId, (sql) => sql<{ id: string; companyRole: CompanyRole }[]>`
      SELECT id, company_role FROM users WHERE company_id = ${companyId} AND is_active AND company_role::text = ANY(${roles as string[]}::text[])`);
    const out: string[] = [];
    for (const x of users) if (await this.access.canAccessProject({ companyId, id: x.id, companyRole: x.companyRole }, projectId)) out.push(x.id);
    return out;
  }

  async notifyUsers(companyId: string, projectId: string, userIds: (string | null | undefined)[], drawingId: string, type: string, title: string, body: string | null, createdBy: string | null, priority: 'normal' | 'high' | 'critical' = 'normal'): Promise<void> {
    const ids = Array.from(new Set(userIds.filter((x): x is string => Boolean(x))));
    for (const userId of ids) {
      await this.notifications.create(companyId, {
        userId, type, title, body, resourceType: 'site_drawing', resourceId: drawingId, projectId, createdBy,
        category: 'drawing', priority, actionRequired: type !== 'edar_released',
      }).catch((err) => this.logger.warn(`EDAR notification ${type} to ${userId} failed: ${errorMessage(err)}`));
    }
  }

  private async notifySubmission(u: User, projectId: string, drawings: DrawingCtx[], reviewerId: string | null): Promise<void> {
    const reviewers = await this.projectUsersWithRoles(u.companyId, projectId, EDAR_REVIEWER_COMPANY_ROLES.filter((r) => r !== 'super_admin'));
    const to = [reviewerId, ...reviewers].filter((x) => x !== u.id);
    const title = drawings.length === 1
      ? `Engineering review needed: ${drawings[0].drawingNumber} Rev ${drawings[0].revisionNumber}`
      : `Engineering review needed: ${drawings.length} drawings`;
    const body = `Submitted for M4 engineering review. 24-hour review SLA started. Status: ${M4_RELEASE_STATUS_LABELS.PENDING_REVIEW}.`;
    await this.notifyUsers(u.companyId, projectId, to, drawings[0].drawingId, 'edar_review_requested', title, body, u.id, 'high');
  }

  // Used by the SLA job: reviewer (or every reviewer when none is named) and, for escalations, the managers.
  async slaRecipients(companyId: string, projectId: string, reviewerId: string | null, escalate: boolean): Promise<string[]> {
    const reviewers = reviewerId ? [reviewerId] : await this.projectUsersWithRoles(companyId, projectId, EDAR_REVIEWER_COMPANY_ROLES.filter((r) => r !== 'super_admin'));
    const managers = escalate ? await this.projectUsersWithRoles(companyId, projectId, EDAR_ESCALATION_COMPANY_ROLES) : [];
    return Array.from(new Set([...reviewers, ...managers]));
  }

  // Bulk engineering decisions from the register: each drawing goes through the same single-drawing method, with its
  // own checks (reviewer role, consultant A/B, no open actions, not on hold), so one drawing that can't move never
  // blocks or hides the rest. Release is still one record per revision. Hold needs a reason.
  async bulk(u: User, projectId: string, drawingIds: string[], action: 'start' | 'release' | 'hold' | 'resume', reason?: string, note?: string): Promise<{
    done: number; results: { drawingId: string; ok: boolean; status: string | null; error?: string }[];
  }> {
    await this.assertReviewer(u, projectId);
    if (action === 'hold' && !reason?.trim()) throw new BadRequestException('Give the reason for placing the drawings on hold.');
    const results: { drawingId: string; ok: boolean; status: string | null; error?: string }[] = [];
    for (const id of Array.from(new Set(drawingIds))) {
      try {
        const r = action === 'start' ? await this.startReview(u, projectId, id)
          : action === 'release' ? await this.release(u, projectId, id, note)
          : action === 'hold' ? await this.hold(u, projectId, id, reason!.trim())
          : await this.resume(u, projectId, id, note);
        results.push({ drawingId: id, ok: true, status: r.m4ReleaseStatus });
      } catch (err) {
        results.push({ drawingId: id, ok: false, status: null, error: err instanceof Error ? err.message : 'Could not be updated.' });
      }
    }
    return { done: results.filter((r) => r.ok).length, results };
  }
}
