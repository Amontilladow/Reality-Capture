import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { isProjectSubcontractor } from './project-subcontractor';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// Shared by SubcontractorRfiAccessGuard (common/guards/subcontractor-rfi-access.guard.ts);
// "is this user a subcontractor on this specific project" is a single DB
// lookup kept in one place, same pattern as SiteRoleService's own
// isRestricted() for the site-engineer case.
@Injectable()
export class SubcontractorRfiAccessService {
  constructor(private readonly db: DatabaseService) {}

  async isSubcontractor(
    user: { companyId: string; id: string },
    projectId: string | undefined,
  ): Promise<boolean> {
    return isProjectSubcontractor(this.db, user.companyId, projectId, user.id);
  }

  // Cross-project executive view (GET /reports/company-summary):
  // that route has no :projectId segment at all, so the per-project check
  // above can never key off one; SubcontractorRfiAccessGuard calls this
  // instead for that one route. A subcontractor is still a plain `users`
  // row under the project owner's own company_id (see PROJECT_ROLES'
  // own comment), so this has to check membership explicitly rather than
  // relying on tenant isolation to narrow anything.
  async isSubcontractorOnAnyProject(user: { companyId: string; id: string }): Promise<boolean> {
    const [member] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT 1 FROM project_members
      WHERE user_id = ${user.id} AND company_id = ${user.companyId} AND role = 'subcontractor'
      LIMIT 1
    `);
    return Boolean(member);
  }

  // Ownership check for a write to one specific RFI (or its attachments);
  // a subcontractor may only ever mutate an RFI that is itself tagged
  // 'subcontractor' AND that they personally created. Returns false (not a
  // throw) for a missing RFI too; the guard's caller decides what that
  // means (the underlying route handler will 404 on its own once it runs).
  // NCR/SORs a subcontractor may see and close: those addressed to them, or
  // to anyone in their own organization (same organization_name), on this
  // project. Never WIR/MIR (the contractor's own inspection requests).
  async canAccessQaqcRecord(user: { companyId: string; id: string }, projectId: string, qaqcId: string): Promise<boolean> {
    const [row] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT 1 FROM qaqc_records q
      JOIN users a ON a.id = q.assigned_to
      JOIN users me ON me.id = ${user.id}
      WHERE q.id = ${qaqcId} AND q.project_id = ${projectId} AND q.company_id = ${user.companyId}
        AND q.record_type IN ('ncr', 'sor')
        AND (a.id = me.id OR (me.organization_name IS NOT NULL AND lower(a.organization_name) = lower(me.organization_name)))
    `);
    return Boolean(row);
  }

  // Which single records a subcontractor may see at all, on any sub-route
  // (export, comments, attachments, ...): another subcontractor's RFI is
  // hidden; the main contractor's RFIs stay readable. Same rule as
  // RfisService.findOne(). An id that is not a UUID matches nothing.
  async canViewRfi(user: { companyId: string; id: string }, projectId: string, rfiId: string): Promise<boolean> {
    if (!UUID.test(rfiId)) return false;
    const [row] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT 1 FROM rfis
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${user.companyId}
        AND (raised_by_organization_slot IS DISTINCT FROM 'subcontractor' OR created_by = ${user.id})
    `);
    return Boolean(row);
  }

  // Issues are narrower: a subcontractor sees only the ones they raised.
  async canViewIssue(user: { companyId: string; id: string }, projectId: string, issueId: string): Promise<boolean> {
    if (!UUID.test(issueId)) return false;
    const [row] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT 1 FROM issues
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${user.companyId}
        AND created_by = ${user.id}
    `);
    return Boolean(row);
  }

  async ownsRfi(user: { companyId: string; id: string }, rfiId: string): Promise<boolean> {
    const [rfi] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT raised_by_organization_slot, created_by FROM rfis
      WHERE id = ${rfiId} AND company_id = ${user.companyId}
    `);
    if (!rfi) return false;
    return rfi.raisedByOrganizationSlot === 'subcontractor' && rfi.createdBy === user.id;
  }

  // Issues/Snags grants Subcontractor create and view on its own issues only.
  // `issues` has no raised_by_organization_slot like `rfis`, so ownership is
  // simply "did this exact user create it".
  async ownsIssue(user: { companyId: string; id: string }, issueId: string): Promise<boolean> {
    const [issue] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT created_by FROM issues WHERE id = ${issueId} AND company_id = ${user.companyId}
    `);
    return issue?.createdBy === user.id;
  }

  // Document Approvals grants Subcontractor create and view on its own
  // submittals only (same shape as ownsIssue() above). Transmittals are not
  // covered: the grant names submittals specifically.
  async ownsSubmittal(user: { companyId: string; id: string }, submittalId: string): Promise<boolean> {
    const [submittal] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT created_by FROM submittals WHERE id = ${submittalId} AND company_id = ${user.companyId}
    `);
    return submittal?.createdBy === user.id;
  }
}
