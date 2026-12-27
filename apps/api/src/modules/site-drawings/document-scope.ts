import { BadRequestException } from '@nestjs/common';
import {
  DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS, CONTRACTOR_PARTY_TYPES, disciplineTabFor, isDocumentCategory,
  type ContractorPartyType, type DocumentCategory,
} from '@engineeringos/types';
import type { DatabaseService } from '../../database/database.service';
import { SITE_DRAWING_SCOPE, type DocumentIdentityScope } from './drawing-number';

// Projects Documents Hub: one check of a document's category, contractor, submission type and discipline, used by
// the single upload, the ZIP import and the contractor move. Site Drawings take no contractor (no query is made); they may carry a party (Main Contractor / Subcontractor).
// The database enforces the same rules again (migration 131); this gives the person a clear message first.
export interface DocumentScope extends DocumentIdentityScope {
  documentCategory: DocumentCategory;
  submissionType: ContractorPartyType | null;
  discipline?: string;
}

export async function resolveDocumentScope(
db: Pick<DatabaseService, 'withTenant'>, companyId: string, projectId: string,
  dto: { documentCategory?: string; contractorId?: string; submissionType?: string; discipline?: string },
): Promise<DocumentScope> {
  const category = dto.documentCategory ?? 'SITE_DRAWING';
  if (!isDocumentCategory(category)) throw new BadRequestException(`Unknown document category "${category}".`);
  if (category === 'SITE_DRAWING') {
    if (dto.contractorId) throw new BadRequestException('Site Drawings do not take a contractor.');
    if (dto.submissionType && !CONTRACTOR_PARTY_TYPES.includes(dto.submissionType as ContractorPartyType)) throw new BadRequestException('Choose Main Contractor or Subcontractor.');
    // A Site Drawing may be filed under Main Contractor or Subcontractor. Only Subcontractor is stored; nothing
    // stored means Main Contractor (migration 133), so existing and imported drawings need no change.
    return { ...SITE_DRAWING_SCOPE, submissionType: dto.submissionType === 'subcontractor' ? 'subcontractor' : null };
  }
  const rule = DOCUMENT_CATEGORY_RULES[category];
  if (!dto.contractorId) throw new BadRequestException(`Choose the contractor that submitted this document. ${rule.label} are identified by contractor and number.`);
  const party = rule.fixedPartyType ?? (dto.submissionType as ContractorPartyType | undefined) ?? null;
  if (!party) throw new BadRequestException('Choose the submission type: Main Contractor or Subcontractor.');
  if (rule.fixedPartyType && dto.submissionType && dto.submissionType !== rule.fixedPartyType) {
    throw new BadRequestException(`${rule.label} are submitted by the ${rule.fixedPartyType === 'main_contractor' ? 'main contractor' : 'subcontractor'}.`);
  }
  const [contractor] = await db.withTenant(companyId, (sql) => sql<{ id: string; partyType: ContractorPartyType; isActive: boolean }[]>`
    SELECT id, party_type, is_active FROM project_contractors WHERE id = ${dto.contractorId!} AND project_id = ${projectId}
  `);
  if (!contractor) throw new BadRequestException('That contractor is not registered on this project.');
  if (!contractor.isActive) throw new BadRequestException('That contractor is deactivated and cannot be used for new documents.');
  if (contractor.partyType !== party) {
    throw new BadRequestException(`That contractor is registered as ${contractor.partyType === 'main_contractor' ? 'a main contractor' : 'a subcontractor'}, which does not match ${rule.label}${rule.fixedPartyType ? '' : ' with the chosen submission type'}.`);
  }
  const tab = disciplineTabFor(dto.discipline ?? null);
  if (!dto.discipline || !rule.disciplines.includes(tab)) {
    throw new BadRequestException(`Choose the discipline: ${rule.label} are filed under ${rule.disciplines.map((t) => DISCIPLINE_TAB_LABELS[t]).join(' or ')}.`);
  }
  return { documentCategory: category, contractorId: contractor.id, submissionType: party, discipline: DISCIPLINE_TAB_LABELS[tab] };
}

/** A request's document-category filter: omitted or blank means Site Drawings; anything unknown is a 400. */
export function documentCategoryFilter(v: string | undefined): DocumentCategory {
  if (!v || v.trim() === '') return 'SITE_DRAWING';
  if (!isDocumentCategory(v)) throw new BadRequestException(`Unknown document category "${v}". Use one of: ${DOCUMENT_CATEGORIES.join(', ')}.`);
  return v;
}
