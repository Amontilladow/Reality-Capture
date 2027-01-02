import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Row } from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { SessionInvalidationService } from '../auth/session-invalidation.service';
import { PaymentRequiredException } from '../../common/exceptions/payment-required.exception';
import type { CreateProjectDto } from './dto/create-project.dto';
import type { UpdateProjectDto } from './dto/update-project.dto';
import type { AddMemberDto } from './dto/add-member.dto';
import type { CreatePermissionGrantDto } from './dto/create-permission-grant.dto';
import type { UpsertOrganizationDto } from './dto/upsert-organization.dto';
import type { PaginationQuery, Project, ProjectPermission, ProjectOrganizationSlot } from '@engineeringos/types';
import { EXTERNAL_MODULES, offeredLevels, type AccessLevel, type ExternalModule, PROJECT_ORGANIZATION_SLOTS, fileExtensionOf } from '@engineeringos/types';
import { getOrgCategory, type CompanyRole } from '@engineeringos/types';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { generateSignupCode } from '../tenancy/tenancy.service';
import { joinLinkColumnsReady } from './join-link';
import { pageWindow } from '../../database/page-window';

const BRANDING_MAX_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB: small letterhead/seal images, not photos
// The project's photo on the Projects page cards (Moe, 24 Dec 2026). A real photo, so it gets more room than a logo.
const COVER_MAX_SIZE_BYTES = 8 * 1024 * 1024;
const COVER_CONTENT_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly subscription: SubscriptionService,
    private readonly storage: StorageService,
    private readonly projectAccess: ProjectAccessService,
    // Tells the chat gateway to drop a removed user's live sockets from the project room.
    private readonly invalidation: SessionInvalidationService,
  ) {}

  async findAll(companyId: string, query: PaginationQuery, caller?: { userId: string; companyRole: CompanyRole }, restrictToProjectIds?: string[] | null) {
    // Hybrid project-access policy: outside the management team, a user's list
    // is limited to projects they belong to (applied when PROJECT_ACCESS_MODE=enforce).
    // RestrictToProjectIds is an explicit list (an API key's project scope); it takes
    // precedence over the user-based filter.
    const visibleIds = restrictToProjectIds ?? (caller
      ? await this.projectAccess.accessibleProjectIds(companyId, caller.userId, caller.companyRole)
      : null);
    const { page, perPage, offset } = pageWindow(query);
    const search = query.search ? `%${query.search}%` : null;

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT
        p.id, p.name, p.code, p.description, p.location, p.country, p.city,
        p.status, p.start_date, p.expected_end_date, p.cover_image_url,
        p.created_at, p.updated_at,
        COUNT(DISTINCT pm.user_id) AS member_count,
        COUNT(DISTINCT c.id)       AS capture_count,
        COUNT(DISTINCT i.id) FILTER (WHERE i.status NOT IN ('resolved','closed','void')) AS open_issue_count,
        COUNT(*) OVER() AS full_count
      FROM projects p
      LEFT JOIN project_members pm ON pm.project_id = p.id
      LEFT JOIN captures c ON c.project_id = p.id AND c.origin = 'site'
      LEFT JOIN issues i ON i.project_id = p.id
      WHERE p.company_id = ${companyId}
        AND p.status != 'archived'
        AND (${visibleIds}::uuid[] IS NULL OR p.id = ANY(${visibleIds}::uuid[]))
        AND (${search}::text IS NULL OR LOWER(p.name) LIKE LOWER(${search}) OR LOWER(p.code) LIKE LOWER(${search}))
      GROUP BY p.id
      ORDER BY p.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(await this.withCoverUrls(rows as unknown as (Row & CoverRow)[]), page, perPage);
  }

  // projects.cover_image_url (from migration 001, unused until 24 Dec 2026) holds the cover photo's STORAGE KEY, like
  // logo_storage_key; it is turned into a fresh presigned read URL on every read and never stored as a URL. A value
  // that is already a full URL (none exist today) is passed through unchanged.
  private async withCoverUrls<T extends CoverRow>(rows: T[]): Promise<T[]> {
    const keys = rows.map((r) => r.coverImageUrl).filter((k): k is string => Boolean(k) && !/^https?:\/\//i.test(k as string));
    if (keys.length === 0) return rows;
    const urls = await this.storage.resolveUrls(keys);
    return rows.map((r) => (r.coverImageUrl && urls.has(r.coverImageUrl) ? ({ ...r, coverImageUrl: urls.get(r.coverImageUrl) } as T) : r));
  }

  async findOne(companyId: string, projectId: string): Promise<Project> {
    const [project] = await this.db.withTenant(companyId, sql => sql<Project[]>`
      SELECT p.*,
        COUNT(DISTINCT pm.user_id) AS member_count,
        COUNT(DISTINCT c.id)       AS capture_count,
        COUNT(DISTINCT i.id) FILTER (WHERE i.status NOT IN ('resolved','closed','void')) AS open_issue_count
      FROM projects p
      LEFT JOIN project_members pm ON pm.project_id = p.id
      LEFT JOIN captures c ON c.project_id = p.id AND c.origin = 'site'
      LEFT JOIN issues i ON i.project_id = p.id
      WHERE p.id = ${projectId} AND p.company_id = ${companyId}
      GROUP BY p.id
    `);

    if (!project) throw new NotFoundException(`Project ${projectId} not found.`);

    // Resolve branding storage keys to live presigned read URLs at read
    // time; never persist a URL that can expire, same convention as
    // every other file reference in this codebase.
    const urls = await this.storage.resolveUrls([project.logoStorageKey, project.stampStorageKey]);
    const [withCover] = await this.withCoverUrls([project as Project & CoverRow]);
    return {
      ...withCover,
      logoUrl: project.logoStorageKey ? urls.get(project.logoStorageKey) : undefined,
      stampUrl: project.stampStorageKey ? urls.get(project.stampStorageKey) : undefined,
    };
  }

  async create(companyId: string, userId: string, dto: CreateProjectDto) {
    const limitCheck = await this.subscription.checkLimit(companyId, 'projects');
    if (!limitCheck.allowed) {
      throw new PaymentRequiredException('projects', limitCheck.reason);
    }

    return this.db.withTenant(companyId, async (sql) => {
      const [project] = await sql`
        INSERT INTO projects (
          company_id, name, code, description, location, country, city,
          start_date, expected_end_date, created_by,
          org_code, client_name, lead_designer, consultant_name,
          technical_advisor, pmc_name, main_contractor, subcontractor
        ) VALUES (
          ${companyId}, ${dto.name}, ${dto.code ?? null}, ${dto.description ?? null},
          ${dto.location ?? null}, ${dto.country ?? null}, ${dto.city ?? null},
          ${dto.startDate ?? null}, ${dto.expectedEndDate ?? null}, ${userId},
          ${dto.orgCode ?? null}, ${dto.clientName ?? null}, ${dto.leadDesigner ?? null}, ${dto.consultantName ?? null},
          ${dto.technicalAdvisor ?? null}, ${dto.pmcName ?? null}, ${dto.mainContractor ?? null}, ${dto.subcontractor ?? null}
        )
        RETURNING *
      `;

      // Auto-add creator as project_lead
      await sql`
        INSERT INTO project_members (project_id, user_id, company_id, role, invited_by)
        VALUES (${project.id}, ${userId}, ${companyId}, 'project_lead', ${userId})
      `;

      return project;
    });
  }

  async update(companyId: string, projectId: string, dto: UpdateProjectDto) {
    await this.findOne(companyId, projectId);

    // Real post-upload size enforcement for a logo/stamp actually being set
    // in this request; getBrandingUploadUrl() below only ever checked the
    // client-declared size, and this generic update() is the one place a
    // logoStorageKey/stampStorageKey value is ever persisted. Only runs when
    // the field is actually present in this PATCH, so an update that leaves
    // the logo/stamp untouched is unaffected.
    if (dto.logoStorageKey) await this.assertBrandingImageWithinLimit(companyId, projectId, dto.logoStorageKey);
    if (dto.stampStorageKey) await this.assertBrandingImageWithinLimit(companyId, projectId, dto.stampStorageKey);

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE projects SET
        name              = COALESCE(${dto.name ?? null}, name),
        code              = COALESCE(${dto.code ?? null}, code),
        description       = COALESCE(${dto.description ?? null}, description),
        location          = COALESCE(${dto.location ?? null}, location),
        country           = COALESCE(${dto.country ?? null}, country),
        city              = COALESCE(${dto.city ?? null}, city),
        status            = COALESCE(${dto.status ?? null}, status),
        start_date        = COALESCE(${dto.startDate ?? null}, start_date),
        expected_end_date = COALESCE(${dto.expectedEndDate ?? null}, expected_end_date),
        phase             = COALESCE(${dto.phase ?? null}, phase),
        org_code          = COALESCE(${dto.orgCode ?? null}, org_code),
        client_name       = COALESCE(${dto.clientName ?? null}, client_name),
        lead_designer     = COALESCE(${dto.leadDesigner ?? null}, lead_designer),
        consultant_name   = COALESCE(${dto.consultantName ?? null}, consultant_name),
        technical_advisor = COALESCE(${dto.technicalAdvisor ?? null}, technical_advisor),
        pmc_name          = COALESCE(${dto.pmcName ?? null}, pmc_name),
        main_contractor   = COALESCE(${dto.mainContractor ?? null}, main_contractor),
        subcontractor     = COALESCE(${dto.subcontractor ?? null}, subcontractor),
        logo_storage_key  = COALESCE(${dto.logoStorageKey ?? null}, logo_storage_key),
        stamp_storage_key = COALESCE(${dto.stampStorageKey ?? null}, stamp_storage_key),
        updated_at        = NOW()
      WHERE id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // Resolve immediately so the frontend can show the new thumbnail
    // without a second round trip; same as findOne() above.
    const urls = await this.storage.resolveUrls([updated.logoStorageKey as string, updated.stampStorageKey as string]);
    const [withCover] = await this.withCoverUrls([updated as unknown as CoverRow]);
    return {
      ...withCover,
      logoUrl: updated.logoStorageKey ? urls.get(updated.logoStorageKey as string) : undefined,
      stampUrl: updated.stampStorageKey ? urls.get(updated.stampStorageKey as string) : undefined,
    };
  }

  // Presigned upload URL for a project's logo/stamp image; client PUTs the
  // file directly to storage, then PATCHes the project with the resulting
  // storageKey (reusing the same update() path every other project field
  // uses), no separate "register" endpoint needed.
  async getBrandingUploadUrl(companyId: string, projectId: string, filename: string, sizeBytes: number, kind: 'logo' | 'stamp') {
    // getBrandingUploadUrl has no @RequireProjectPermission gate (see
    // projects.controller.ts) and didn't previously call findOne() either;
    // confirm the project is actually this company's before issuing a URL.
    await this.findOne(companyId, projectId);

    const ext = fileExtensionOf(filename);
    if (!['jpg', 'jpeg', 'png'].includes(ext)) {
      throw new BadRequestException(`Logo/stamp images must be JPG or PNG (got ".${ext}").`);
    }
    if (sizeBytes > BRANDING_MAX_SIZE_BYTES) {
      throw new BadRequestException(`Image too large (${(sizeBytes / 1024 / 1024).toFixed(1)} MB). Max: ${BRANDING_MAX_SIZE_BYTES / 1024 / 1024} MB.`);
    }
    const key = this.storage.generateKey(companyId, projectId, 'branding', `${kind}-${filename}`);
    const { uploadUrl } = await this.storage.getUploadUrl(key, 'application/octet-stream', sizeBytes);
    return { uploadUrl, storageKey: key };
  }

  // ── Project cover photo (Projects page cards) ─────────────────
  // Only a super admin may upload or change it (Moe, 24 Dec 2026: "only the super admin"); the controller enforces
  // that with @Roles('super_admin'). Same two-step flow as the logo: presigned PUT, then save the key.
  async getCoverUploadUrl(companyId: string, projectId: string, filename: string, sizeBytes: number) {
    await this.findOne(companyId, projectId);
    const ext = fileExtensionOf(filename);
    const contentType = COVER_CONTENT_TYPES[ext];
    if (!contentType) throw new BadRequestException(`The project photo must be a JPG, PNG or WebP image (got ".${ext}").`);
    if (sizeBytes > COVER_MAX_SIZE_BYTES) {
      throw new BadRequestException(`Photo too large (${(sizeBytes / 1024 / 1024).toFixed(1)} MB). Max: ${COVER_MAX_SIZE_BYTES / 1024 / 1024} MB.`);
    }
    const key = this.storage.generateKey(companyId, projectId, 'branding', `cover-${filename}`);
    const { uploadUrl } = await this.storage.getUploadUrl(key, contentType, sizeBytes);
    return { uploadUrl, storageKey: key, contentType };
  }

  // Saves (or, with null, removes) the project's cover photo. Returns the fresh read URL.
  async setCover(companyId: string, projectId: string, storageKey: string | null): Promise<{ coverImageUrl: string | null }> {
    await this.findOne(companyId, projectId);
    if (storageKey) {
      assertStorageKeyOwnedBy(storageKey, companyId, projectId, ['branding']);
      await verifyUploadedSize(this.storage, storageKey, COVER_MAX_SIZE_BYTES, { noun: 'photo', before: 'saving', limitFor: 'a project photo' });
    }
    await this.db.withTenant(companyId, sql => sql`
      UPDATE projects SET cover_image_url = ${storageKey}, updated_at = NOW()
      WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    if (!storageKey) return { coverImageUrl: null };
    const urls = await this.storage.resolveUrls([storageKey]);
    return { coverImageUrl: urls.get(storageKey) ?? null };
  }

  // ── Project organizations ─────────────────────────────────────
  // 5 fixed stakeholder slots per project (client/pmc/ldc/main_contractor/
  // subcontractor); see PROJECT_ORGANIZATION_SLOTS. Rows only exist once
  // someone has configured that slot; unconfigured slots are simply absent
  // from this list (not padded with empty placeholders; the caller, e.g.
  // RfiDetailPage's OrganizationSlotRow, renders its own placeholder for a
  // slot with no matching row).
  private assertValidSlot(slot: string): asserts slot is ProjectOrganizationSlot {
    if (!(PROJECT_ORGANIZATION_SLOTS as readonly string[]).includes(slot)) {
      throw new BadRequestException(`Invalid organization slot '${slot}'. Must be one of: ${PROJECT_ORGANIZATION_SLOTS.join(', ')}.`);
    }
  }

  async getOrganizations(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT * FROM project_organizations
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      ORDER BY slot
    `);
    // Resolve storage keys to live presigned read URLs at read time;
    // never persist a URL that can expire, same convention as everywhere
    // else in this codebase (see getAttachments() in rfis.service.ts).
    const urls = await this.storage.resolveUrls(rows.map(r => r.logoStorageKey as string));
    return rows.map(r => ({ ...r, logoUrl: r.logoStorageKey ? urls.get(r.logoStorageKey as string) : undefined }));
  }

  async upsertOrganization(companyId: string, projectId: string, slot: string, dto: UpsertOrganizationDto) {
    this.assertValidSlot(slot);
    await this.findOne(companyId, projectId);

    // Same rationale as update()'s logo/stamp check; this is the one place
    // an organization's logoStorageKey value is ever persisted, and only
    // runs when the field is actually present in this request.
    if (dto.logoStorageKey) await this.assertBrandingImageWithinLimit(companyId, projectId, dto.logoStorageKey);

    const [row] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO project_organizations (project_id, company_id, slot, name, org_ref, contact_name, contact_email, logo_storage_key)
      VALUES (${projectId}, ${companyId}, ${slot}, ${dto.name ?? null}, ${dto.orgRef ?? null}, ${dto.contactName ?? null}, ${dto.contactEmail ?? null}, ${dto.logoStorageKey ?? null})
      ON CONFLICT (project_id, slot) DO UPDATE SET
        name             = COALESCE(${dto.name ?? null}, project_organizations.name),
        org_ref          = COALESCE(${dto.orgRef ?? null}, project_organizations.org_ref),
        contact_name     = COALESCE(${dto.contactName ?? null}, project_organizations.contact_name),
        contact_email    = COALESCE(${dto.contactEmail ?? null}, project_organizations.contact_email),
        logo_storage_key = COALESCE(${dto.logoStorageKey ?? null}, project_organizations.logo_storage_key),
        updated_at       = NOW()
      RETURNING *
    `);

    const urls = await this.storage.resolveUrls([row.logoStorageKey as string]);
    return { ...row, logoUrl: row.logoStorageKey ? urls.get(row.logoStorageKey as string) : undefined };
  }

  async setModuleAccess(companyId: string, projectId: string, slot: string, modules: Record<string, string>) {
    this.assertValidSlot(slot);
    if (slot === 'main_contractor') throw new BadRequestException('The main contractor is not limited by module.');
    for (const [module, level] of Object.entries(modules)) {
      const known = EXTERNAL_MODULES.some((m) => m.key === module);
      if (!known || !offeredLevels(slot, module as ExternalModule).includes(level as AccessLevel)) {
        throw new BadRequestException(`'${module}' cannot be set to '${level}' for this company.`);
      }
    }
    await this.findOne(companyId, projectId);
    const [row] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO project_organizations (project_id, company_id, slot, module_access)
      VALUES (${projectId}, ${companyId}, ${slot}, ${sql.json(modules)})
      ON CONFLICT (project_id, slot) DO UPDATE SET module_access = ${sql.json(modules)}, updated_at = NOW()
      RETURNING *
    `);
    return row;
  }

  // Mirrors getBrandingUploadUrl() exactly (jpg/jpeg/png only, 2MB max);
  // these are the same kind of small letterhead-style logo image, sharing
  // the generic 'branding' storage-key type rather than a new one.
  async getOrganizationLogoUploadUrl(companyId: string, projectId: string, slot: string, filename: string, sizeBytes: number) {
    this.assertValidSlot(slot);
    const ext = fileExtensionOf(filename);
    if (!['jpg', 'jpeg', 'png'].includes(ext)) {
      throw new BadRequestException(`Logo images must be JPG or PNG (got ".${ext}").`);
    }
    if (sizeBytes > BRANDING_MAX_SIZE_BYTES) {
      throw new BadRequestException(`Image too large (${(sizeBytes / 1024 / 1024).toFixed(1)} MB). Max: ${BRANDING_MAX_SIZE_BYTES / 1024 / 1024} MB.`);
    }
    const key = this.storage.generateKey(companyId, projectId, 'branding', `org-${slot}-${filename}`);
    const { uploadUrl } = await this.storage.getUploadUrl(key, 'application/octet-stream', sizeBytes);
    return { uploadUrl, storageKey: key };
  }

  // ── Project organization membership ──────────────────────
  // Which of the project's 5 stakeholder slots an existing project member
  // personally belongs to; distinct from both their own project role
  // (project_members.role, their individual capability on the project) and
  // the slot's own branding/contact row (project_organizations above, which
  // has no user link at all). One slot per user per project (see migration
  // 060's UNIQUE(project_id, user_id)): someone acts as exactly one
  // stakeholder party on a given project, not several at once.
  async getOrganizationMembers(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    return this.db.withTenant(companyId, sql => sql`
      SELECT m.id, m.slot, m.added_at,
             u.id AS user_id, u.first_name, u.last_name, u.email, u.avatar_url
      FROM project_organization_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.project_id = ${projectId} AND m.company_id = ${companyId}
        -- A designation describes an existing project member; a leftover row for someone already removed from the
        -- project (written before removal also cleared it) must not keep showing them.
        AND EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = m.project_id AND pm.user_id = m.user_id)
      ORDER BY m.slot, u.first_name, u.last_name
    `);
  }

  // The target must already be a project member; an organization slot
  // describes which stakeholder party an existing project member belongs
  // to, not a separate way onto the project. Reassigning someone already
  // in a different slot just moves them (ON CONFLICT ... DO UPDATE), since
  // a person holds at most one slot per project.
  async addOrganizationMember(companyId: string, projectId: string, slot: string, userId: string, addedBy: string) {
    this.assertValidSlot(slot);
    await this.findOne(companyId, projectId);

    const [existingMember] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
    `);
    if (!existingMember) {
      throw new BadRequestException('That person must already be a project member before being assigned an organization slot.');
    }

    const [row] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO project_organization_members (project_id, company_id, slot, user_id, added_by)
      VALUES (${projectId}, ${companyId}, ${slot}, ${userId}, ${addedBy})
      ON CONFLICT (project_id, user_id) DO UPDATE SET
        slot = ${slot}, added_by = ${addedBy}, added_at = NOW()
      RETURNING *
    `);
    return row;
  }

  async removeOrganizationMember(companyId: string, projectId: string, userId: string) {
    // Same withTenant requirement as removeMember() below; without it the
    // DELETE's WHERE-matched rows are invisible under RLS, so it silently
    // deletes 0 rows instead of erroring.
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM project_organization_members
      WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
    `);
    if (result.count === 0) {
      throw new NotFoundException('That person does not currently hold an organization slot on this project.');
    }
    return { message: 'Organization membership removed.' };
  }

  async getMembers(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    return this.db.withTenant(companyId, sql => sql`
      SELECT pm.id, pm.role, pm.joined_at,
             u.id AS user_id, u.first_name, u.last_name, u.email,
             u.company_role, u.avatar_url
      FROM project_members pm
      JOIN users u ON u.id = pm.user_id
      WHERE pm.project_id = ${projectId}
      ORDER BY u.first_name, u.last_name
    `);
  }

  // Everyone who may be handed work on this project (see ProjectAccessService.listAssignableUsers()).
  // Same shape as getMembers() so the web forms can use either list.
  // The roster carries names, emails and avatars, so unlike most project routes it is closed to people without
  // access to the project whatever PROJECT_ACCESS_MODE is set to (members, all-projects roles and grant holders pass).
  async getAssignableMembers(companyId: string, projectId: string, caller?: { userId: string; companyRole: CompanyRole }) {
    await this.findOne(companyId, projectId);
    if (caller && !(await this.projectAccess.canAccessProject({ companyId, id: caller.userId, companyRole: caller.companyRole }, projectId))) {
      throw new ForbiddenException({ code: 'PROJECT_ACCESS_DENIED', message: 'You are not a member of this project.' });
    }
    return this.projectAccess.listAssignableUsers(companyId, projectId);
  }

  // ── Project join link ───────────────────────────────────────────────────
  // One code per project, separate from the company-wide sign-up code. Opening /signup?code=<code> creates an
  // account that waits for approval, and approval also adds the person to THIS project (see UsersService.update).
  // Replacing the code only affects this project's link.
  private async assertJoinLinkAvailable() {
    if (!(await joinLinkColumnsReady(this.db))) {
      throw new BadRequestException('Project join links are not available yet: the database update that enables them has not been applied.');
    }
  }

  async getJoinCode(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    if (!(await joinLinkColumnsReady(this.db))) return { joinCode: null, available: false };
    const [row] = await this.db.withTenant(companyId, sql => sql`SELECT join_code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`);
    return { joinCode: (row?.joinCode as string | null) ?? null, available: true };
  }

  async regenerateJoinCode(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    await this.assertJoinLinkAvailable();
    const code = generateSignupCode();
    const [row] = await this.db.withTenant(companyId, sql => sql`
      UPDATE projects SET join_code = ${code}, updated_at = NOW()
      WHERE id = ${projectId} AND company_id = ${companyId}
      RETURNING join_code
    `);
    return { joinCode: row.joinCode as string, available: true };
  }

  // ── Requests to join through the project link ───────────────────────────
  // The link never creates an account. Only a signed-in, approved member of the SAME company can use it, and it only
  // files a request; a person with authority over the team approves it and chooses the project role.
  async requestToJoin(user: { id: string; companyId: string }, code: string) {
    await this.assertJoinLinkAvailable();
    const [project] = await this.db.withSystemBypass(sql => sql`SELECT id, company_id, name FROM projects WHERE join_code = ${code}`);
    // One generic answer for an unknown code and for a code from another company, so a link reveals nothing.
    if (!project || project.companyId !== user.companyId) throw new NotFoundException('This link is not valid for your account.');
    const projectId = project.id as string;
    const result = await this.db.withTenant(user.companyId, async (sql) => {
      const [me] = await sql`SELECT is_active, requested_company_role FROM users WHERE id = ${user.id} AND company_id = ${user.companyId}`;
      if (!me?.isActive || me.requestedCompanyRole) throw new ForbiddenException('Your account must be approved by your company administrator before you can join a project.');
      const [member] = await sql`SELECT 1 AS m FROM project_members WHERE project_id = ${projectId} AND user_id = ${user.id}`;
      if (member) return 'member' as const;
      await sql`
        INSERT INTO project_join_requests (company_id, project_id, user_id)
        VALUES (${user.companyId}, ${projectId}, ${user.id})
        ON CONFLICT (project_id, user_id) DO UPDATE SET status = 'pending', requested_at = NOW(), decided_by = NULL, decided_at = NULL
      `;
      return 'pending' as const;
    });
    return { status: result, projectId, projectName: project.name as string };
  }

  async listJoinRequests(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    if (!(await joinLinkColumnsReady(this.db))) return [];
    return this.db.withTenant(companyId, sql => sql`
      SELECT r.id, r.user_id, r.requested_at, u.first_name, u.last_name, u.email, u.company_role
        FROM project_join_requests r JOIN users u ON u.id = r.user_id AND u.company_id = r.company_id
       WHERE r.project_id = ${projectId} AND r.company_id = ${companyId} AND r.status = 'pending'
       ORDER BY r.requested_at
    `);
  }

  async decideJoinRequest(companyId: string, projectId: string, requestId: string, decidedBy: string, dto: { approve: boolean; role?: string }) {
    await this.findOne(companyId, projectId);
    await this.assertJoinLinkAvailable();
    return this.db.withTenant(companyId, async (sql) => {
      const [request] = await sql`
        SELECT r.id, r.user_id, u.company_role FROM project_join_requests r JOIN users u ON u.id = r.user_id AND u.company_id = r.company_id
         WHERE r.id = ${requestId} AND r.project_id = ${projectId} AND r.company_id = ${companyId} AND r.status = 'pending'`;
      if (!request) throw new NotFoundException('This request was not found or has already been decided.');
      if (dto.approve) {
        const role = getOrgCategory(request.companyRole as CompanyRole) === 'subcontractor' ? 'subcontractor' : (dto.role ?? 'viewer');
        await sql`
          INSERT INTO project_members (project_id, user_id, company_id, role, invited_by)
          VALUES (${projectId}, ${request.userId as string}, ${companyId}, ${role}, ${decidedBy})
          ON CONFLICT (project_id, user_id) DO NOTHING
        `;
      }
      await sql`UPDATE project_join_requests SET status = ${dto.approve ? 'approved' : 'rejected'}, decided_by = ${decidedBy}, decided_at = NOW() WHERE id = ${requestId}`;
      return { id: requestId, status: dto.approve ? 'approved' : 'rejected' };
    });
  }

  async addMember(companyId: string, projectId: string, invitedBy: string, dto: AddMemberDto) {
    await this.findOne(companyId, projectId);
    // Must go through withTenant: project_members has a tenant_isolation RLS
    // policy keyed on app.current_company_id. A plain this.db.query() never sets
    // that, so under any DB role that isn't the table owner/a superuser, the
    // implicit WITH CHECK (mirroring the USING clause, since none is declared)
    // rejects the insert outright with "new row violates row-level security policy".
    // Subcontractor staff (a title in the 'subcontractor' org category) always
    // join a project as 'subcontractor', whatever role was picked, so every
    // subcontractor protection (SubcontractorRfiAccessGuard, own-company
    // scoping) applies to them.
    const [target] = await this.db.withTenant(companyId, sql => sql`
      SELECT company_role FROM users WHERE id = ${dto.userId} AND company_id = ${companyId}
    `);
    const role = target && getOrgCategory(target.companyRole as CompanyRole) === 'subcontractor' ? 'subcontractor' : dto.role;
    const [member] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO project_members (project_id, user_id, company_id, role, invited_by)
      VALUES (${projectId}, ${dto.userId}, ${companyId}, ${role}, ${invitedBy})
      ON CONFLICT (project_id, user_id) DO UPDATE SET role = ${role}
      RETURNING *
    `);
    return member;
  }

  // Several people in one action: membership and organization together, in one transaction. A person's role on the
  // project follows the same rule as addMember() (subcontractor staff always join as 'subcontractor'), but an
  // existing member's role is left exactly as it is, so this can never demote a Project Lead. Everyone must be an
  // active person of this company; one bad id rejects the whole request, so a half-applied team is never left behind.
  async bulkAddMembers(companyId: string, projectId: string, invitedBy: string, dto: { userIds: string[]; role?: 'viewer' | 'project_lead'; organizationSlot?: string }) {
    if (dto.organizationSlot) this.assertValidSlot(dto.organizationSlot);
    await this.findOne(companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const people = await sql`SELECT id, company_role FROM users WHERE id = ANY(${dto.userIds}::uuid[]) AND company_id = ${companyId} AND is_active = true`;
      if (people.length !== dto.userIds.length) {
        throw new BadRequestException(`${dto.userIds.length - people.length} of the selected people were not found as active members of your company.`);
      }
      const existing = new Set((await sql`SELECT user_id FROM project_members WHERE project_id = ${projectId} AND company_id = ${companyId} AND user_id = ANY(${dto.userIds}::uuid[])`).map((r) => r.userId as string));
      let added = 0;
      for (const p of people) {
        const id = p.id as string;
        if (!existing.has(id)) {
          const role = getOrgCategory(p.companyRole as CompanyRole) === 'subcontractor' ? 'subcontractor' : (dto.role ?? 'viewer');
          await sql`INSERT INTO project_members (project_id, user_id, company_id, role, invited_by) VALUES (${projectId}, ${id}, ${companyId}, ${role}, ${invitedBy})
                    ON CONFLICT (project_id, user_id) DO NOTHING`;
          added += 1;
        }
        if (dto.organizationSlot) {
          await sql`INSERT INTO project_organization_members (project_id, company_id, slot, user_id, added_by)
                    VALUES (${projectId}, ${companyId}, ${dto.organizationSlot}, ${id}, ${invitedBy})
                    ON CONFLICT (project_id, user_id) DO UPDATE SET slot = ${dto.organizationSlot}, added_by = ${invitedBy}, added_at = NOW()`;
        }
      }
      return { added, alreadyMembers: people.length - added, organizationSlot: dto.organizationSlot ?? null };
    });
  }

  // Set (or clear, with slot = null) the organization of several existing project members at once.
  async bulkSetOrganization(companyId: string, projectId: string, addedBy: string, userIds: string[], slot: string | null) {
    if (slot !== null) this.assertValidSlot(slot);
    await this.findOne(companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const members = await sql`SELECT user_id FROM project_members WHERE project_id = ${projectId} AND company_id = ${companyId} AND user_id = ANY(${userIds}::uuid[])`;
      if (members.length !== userIds.length) {
        throw new BadRequestException('Everyone you select must already be a member of this project.');
      }
      if (slot === null) {
        const r = await sql`DELETE FROM project_organization_members WHERE project_id = ${projectId} AND company_id = ${companyId} AND user_id = ANY(${userIds}::uuid[])`;
        return { updated: r.count, slot: null };
      }
      for (const id of userIds) {
        await sql`INSERT INTO project_organization_members (project_id, company_id, slot, user_id, added_by)
                  VALUES (${projectId}, ${companyId}, ${slot}, ${id}, ${addedBy})
                  ON CONFLICT (project_id, user_id) DO UPDATE SET slot = ${slot}, added_by = ${addedBy}, added_at = NOW()`;
      }
      return { updated: userIds.length, slot };
    });
  }

  async findUserIdByEmail(companyId: string, email: string): Promise<string | null> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT id FROM users WHERE LOWER(email) = LOWER(${email}) AND company_id = ${companyId}
    `);
    return row ? (row.id as string) : null;
  }

  async removeMember(companyId: string, projectId: string, userId: string) {
    // Same withTenant requirement as addMember() above; without it, the
    // DELETE's WHERE-matched rows are invisible under RLS (company_id compared
    // against a NULL current_company_id), so it silently deletes 0 rows instead
    // of erroring. Checking result.count turns that into a real 404 instead of
    // a false "success" that leaves the member still sitting in the list.
    // The organization designation (client/PMC/main contractor...) belongs to the membership, so it goes with it, in
    // the same transaction: otherwise a removed invitee keeps appearing under that organization.
    const { removedMember, removedSlot } = await this.db.withTenant(companyId, async (sql) => {
      const member = await sql`
        DELETE FROM project_members
        WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
      `;
      const slot = await sql`
        DELETE FROM project_organization_members
        WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
      `;
      return { removedMember: member.count, removedSlot: slot.count };
    });
    // Nothing removed at all is a real 404; a leftover designation with no membership is cleaned up and succeeds.
    if (removedMember === 0 && removedSlot === 0) {
      throw new NotFoundException('That person is not a member of this project.');
    }
    // REST access ends immediately (membership is read per request); also end live chat delivery.
    this.invalidation.projectAccessRevoked(userId, projectId);
    return { message: 'Member removed from project.' };
  }

  // ── Per-project permission grants ────────────────────────────────────────
  // super_admin has full authority everywhere and project_lead has it on
  // their own project by default (see ProjectPermissionGuard): these
  // grants exist purely to extend a specific company_admin's reach to a
  // specific project without making it company-wide or permanent.
  async getPermissionGrants(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
    return this.db.withTenant(companyId, sql => sql`
      SELECT g.id, g.permission, g.granted_at,
             u.id AS user_id, u.first_name, u.last_name, u.email,
             gb.first_name AS granted_by_first_name, gb.last_name AS granted_by_last_name
      FROM project_permission_grants g
      JOIN users u ON u.id = g.user_id
      JOIN users gb ON gb.id = g.granted_by
      WHERE g.project_id = ${projectId}
      ORDER BY u.first_name, u.last_name, g.permission
    `);
  }

  async grantPermission(companyId: string, projectId: string, grantedBy: string, dto: CreatePermissionGrantDto) {
    await this.findOne(companyId, projectId);

    // Grants exist to extend company_admin's reach: anyone else either
    // already has full authority (super_admin) or gets it a different way
    // (project_lead on their own project), so granting to any other role
    // would be meaningless or a way to route around the role system.
    const [target] = await this.db.withTenant(companyId, sql => sql`
      SELECT company_role, is_active, requested_company_role FROM users WHERE id = ${dto.userId}
    `);
    if (!target) throw new NotFoundException('User not found.');
    if (target.companyRole !== 'company_admin') {
      throw new BadRequestException('Permission grants can only be given to a company_admin.');
    }
    if (!target.isActive) {
      throw new BadRequestException('Cannot grant a permission to a deactivated account.');
    }
    if (target.requestedCompanyRole) {
      throw new BadRequestException('This account is still awaiting approval and cannot be granted permissions yet.');
    }

    const [grant] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO project_permission_grants (project_id, user_id, company_id, permission, granted_by)
      VALUES (${projectId}, ${dto.userId}, ${companyId}, ${dto.permission}, ${grantedBy})
      ON CONFLICT (project_id, user_id, permission) DO NOTHING
      RETURNING id, permission, granted_at
    `);
    return grant ?? { message: 'That permission was already granted.' };
  }

  async revokePermission(companyId: string, projectId: string, userId: string, permission: ProjectPermission) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM project_permission_grants
      WHERE project_id = ${projectId} AND user_id = ${userId} AND permission = ${permission}
    `);
    if (result.count === 0) {
      throw new NotFoundException('That permission grant does not exist.');
    }
    this.invalidation.projectAccessRevoked(userId, projectId);
    return { message: 'Permission revoked.' };
  }

  // ── Building/Level/Location helpers (full CRUD in buildings.module) ─────────
  async getHierarchy(companyId: string, projectId: string) {
    const buildings = await this.db.withTenant(companyId, sql => sql`
      SELECT b.id, b.name, b.code, b.total_levels, b.phase,
        COALESCE(
          json_agg(
            json_build_object(
              'id', l.id, 'name', l.name, 'levelOrder', l.level_order,
              'elevationM', l.elevation_m,
              'locations', COALESCE(loc.locations, '[]'::json)
            ) ORDER BY l.level_order
          ) FILTER (WHERE l.id IS NOT NULL),
          '[]'::json
        ) AS levels
      FROM buildings b
      LEFT JOIN levels l ON l.building_id = b.id
      LEFT JOIN LATERAL (
        SELECT json_agg(
          json_build_object(
            'id', loc.id, 'name', loc.name, 'description', loc.description,
            'captureCount', (SELECT COUNT(*) FROM captures c WHERE c.location_id = loc.id)
          ) ORDER BY loc.name
        ) AS locations
        FROM locations loc
        WHERE loc.level_id = l.id AND loc.archived_at IS NULL
      ) loc ON true
      WHERE b.project_id = ${projectId}
      GROUP BY b.id
      ORDER BY b.name
    `);
    return buildings;
  }

  // Real post-upload size enforcement for a branding image (project logo/
  // stamp or organization logo): getBrandingUploadUrl()/
  // getOrganizationLogoUploadUrl() only ever checked the client-declared
  // size. Both branding uploads are a two-step flow with no dedicated
  // "confirm upload" endpoint of their own; the client PUTs to storage,
  // then PATCHes the storageKey into update()/upsertOrganization(), which
  // reuse the same generic field-update path every other project field
  // uses. Those two call sites *are* the safe, server-controlled completion
  // point (the actual DB write happens there), so this runs there rather
  // than needing a new registration endpoint.
  private async assertBrandingImageWithinLimit(companyId: string, projectId: string, storageKey: string): Promise<void> {
    // Ownership first (403, no storage access); see storage-ownership.ts.
    assertStorageKeyOwnedBy(storageKey, companyId, projectId, ['branding']);
    await verifyUploadedSize(this.storage, storageKey, BRANDING_MAX_SIZE_BYTES, { noun: 'image', before: 'saving', limitFor: 'a logo/stamp image' });
  }
}

export interface CoverRow { coverImageUrl?: string | null }
