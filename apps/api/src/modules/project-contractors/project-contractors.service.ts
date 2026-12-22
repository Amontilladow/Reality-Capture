import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ContractorPartyType, ProjectContractor } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';

// ══════════════════════════════════════════════════════════════════════════
// Projects Documents Hub contractor registry (migration 131, approved 22 Dec 2026).
//
// One source of contractor information: the main contractor / subcontractor held in project settings
// (project_organizations) appear here as LINKED entries whose name always comes from project settings (a
// database trigger keeps it in step, and a rename of a linked entry is made in project settings, not here).
// Extra subcontractors are registered here. Ids are stable: a rename keeps the id, so documents, their history,
// share links and QR codes are unaffected. A contractor used by any document can only be deactivated; the
// database refuses its deletion (foreign key ON DELETE RESTRICT).
// ══════════════════════════════════════════════════════════════════════════

interface ContractorRow {
  id: string; projectId: string; partyType: ContractorPartyType; name: string; projectOrganizationId: string | null;
  isActive: boolean; deactivatedAt: string | null; documentCount: number | string; createdAt: string;
}

const toContractor = (r: ContractorRow): ProjectContractor => ({
  id: r.id, projectId: r.projectId, partyType: r.partyType, name: r.name, projectOrganizationId: r.projectOrganizationId,
  isActive: r.isActive, deactivatedAt: r.deactivatedAt, documentCount: Number(r.documentCount), createdAt: r.createdAt,
});

const pgCode = (err: unknown) => (err as { code?: string } | null)?.code;
const pgConstraint = (err: unknown) => {
  const e = err as { constraint_name?: string; constraint?: string } | null;
  return e ? (e.constraint_name ?? e.constraint) : undefined;
};

@Injectable()
export class ProjectContractorsService {
  constructor(private readonly db: DatabaseService) {}

  async list(companyId: string, projectId: string, opts: { partyType?: string; includeInactive?: boolean } = {}): Promise<ProjectContractor[]> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const partyType = opts.partyType && opts.partyType.trim() !== '' ? opts.partyType : null;
    if (partyType && partyType !== 'main_contractor' && partyType !== 'subcontractor') {
      throw new BadRequestException('partyType must be main_contractor or subcontractor.');
    }
    const rows = await this.db.withTenant(companyId, (sql) => sql<ContractorRow[]>`
      SELECT pc.id, pc.project_id, pc.party_type, COALESCE(NULLIF(btrim(po.name), ''), pc.name) AS name, pc.project_organization_id,
             pc.is_active, pc.deactivated_at, pc.created_at,
             (SELECT count(*) FROM site_drawings d WHERE d.contractor_id = pc.id) AS document_count
      FROM project_contractors pc
      LEFT JOIN project_organizations po ON po.id = pc.project_organization_id
      WHERE pc.project_id = ${projectId}
        AND (${partyType}::text IS NULL OR pc.party_type = ${partyType})
        AND (${opts.includeInactive === true} OR pc.is_active)
      ORDER BY pc.party_type, (pc.project_organization_id IS NULL), lower(pc.name)
    `);
    return rows.map(toContractor);
  }

  async create(companyId: string, projectId: string, userId: string, partyType: ContractorPartyType, rawName: string): Promise<ProjectContractor> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const name = rawName.replace(/\s+/g, ' ').trim();
    if (!name) throw new BadRequestException('Enter the contractor name.');
    try {
      const [row] = await this.db.withTenant(companyId, (sql) => sql<{ id: string }[]>`
        INSERT INTO project_contractors (company_id, project_id, party_type, name, created_by)
        VALUES (${companyId}, ${projectId}, ${partyType}, ${name}, ${userId}) RETURNING id
      `);
      return this.get(companyId, projectId, row.id);
    } catch (err) {
      if (pgCode(err) === '23505' && pgConstraint(err) === 'project_contractors_name_unique') {
        throw new ConflictException(`A ${partyType === 'main_contractor' ? 'main contractor' : 'subcontractor'} named "${name}" is already registered on this project (it may be deactivated).`);
      }
      throw err;
    }
  }

  async rename(companyId: string, projectId: string, contractorId: string, rawName: string): Promise<ProjectContractor> {
    const current = await this.get(companyId, projectId, contractorId);
    if (current.projectOrganizationId) {
      throw new ConflictException('This contractor comes from the project settings. Rename it there, so both always show the same name.');
    }
    const name = rawName.replace(/\s+/g, ' ').trim();
    if (!name) throw new BadRequestException('Enter the contractor name.');
    try {
      await this.db.withTenant(companyId, (sql) => sql`
        UPDATE project_contractors SET name = ${name} WHERE id = ${contractorId} AND project_id = ${projectId}
      `);
    } catch (err) {
      if (pgCode(err) === '23505' && pgConstraint(err) === 'project_contractors_name_unique') {
        throw new ConflictException(`Another contractor of this type is already named "${name}" on this project.`);
      }
      throw err;
    }
    return this.get(companyId, projectId, contractorId);
  }

  // Hidden from new uploads; every existing document keeps it (and its name) unchanged.
  async setActive(companyId: string, projectId: string, contractorId: string, userId: string, active: boolean): Promise<ProjectContractor> {
    await this.get(companyId, projectId, contractorId);
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE project_contractors SET is_active = ${active}, deactivated_by = ${active ? null : userId}
      WHERE id = ${contractorId} AND project_id = ${projectId}
    `);
    return this.get(companyId, projectId, contractorId);
  }

  // Only a contractor no document uses. The database is the final authority (ON DELETE RESTRICT).
  async remove(companyId: string, projectId: string, contractorId: string): Promise<void> {
    const current = await this.get(companyId, projectId, contractorId);
    if (current.documentCount > 0) {
      throw new ConflictException(`This contractor is used by ${current.documentCount} document(s), so it cannot be deleted. Deactivate it instead: its documents keep it.`);
    }
    try {
      await this.db.withTenant(companyId, (sql) => sql`DELETE FROM project_contractors WHERE id = ${contractorId} AND project_id = ${projectId}`);
    } catch (err) {
      if (pgCode(err) === '23503') {
        throw new ConflictException('This contractor is now used by a document, so it cannot be deleted. Deactivate it instead.');
      }
      throw err;
    }
  }

  private async get(companyId: string, projectId: string, contractorId: string): Promise<ProjectContractor> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [row] = await this.db.withTenant(companyId, (sql) => sql<ContractorRow[]>`
      SELECT pc.id, pc.project_id, pc.party_type, COALESCE(NULLIF(btrim(po.name), ''), pc.name) AS name, pc.project_organization_id,
             pc.is_active, pc.deactivated_at, pc.created_at,
             (SELECT count(*) FROM site_drawings d WHERE d.contractor_id = pc.id) AS document_count
      FROM project_contractors pc
      LEFT JOIN project_organizations po ON po.id = pc.project_organization_id
      WHERE pc.id = ${contractorId} AND pc.project_id = ${projectId}
    `);
    if (!row) throw new NotFoundException('Contractor not found on this project.');
    return toContractor(row);
  }
}
