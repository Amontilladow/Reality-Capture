// ══════════════════════════════════════════════════════════════════════════
// Projects Documents Hub: document categories, discipline tabs, contractors.
//
// The hub is the Site Drawing Hub's register (site_drawings + site_drawing_revisions, migration 072) with one
// more dimension, document_category (migration 131). Every category runs on the same engine: statuses, stamps,
// revisions and automatic superseding, Share Link / QR, preview, permissions.
//
// Identity (approved 22 Dec 2026):
//   SITE_DRAWING      : project + normalised number                          (unchanged, migration 114)
//   every other one   : project + category + contractor + normalised number  (discipline is NOT part of it)
// Keep DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_CODES and disciplineTabFor() in step with migration 131's
// CHECK constraints and site_document_discipline_tab() function.
// ══════════════════════════════════════════════════════════════════════════

export const DOCUMENT_CATEGORIES = [
  'SITE_DRAWING',
  'MAIN_CONTRACTOR_MATERIAL',
  'SUBCONTRACTOR_MATERIAL',
  'MAIN_CONTRACTOR_CALCULATION',
  'SUBCONTRACTOR_CALCULATION',
  'METHOD_STATEMENT',
] as const;
export type DocumentCategory = typeof DOCUMENT_CATEGORIES[number];
export const DEFAULT_DOCUMENT_CATEGORY: DocumentCategory = 'SITE_DRAWING';

export const DISCIPLINE_TABS = ['CIVIL', 'STRUCTURAL', 'ARCHITECTURAL', 'MEP', 'ID', 'OTHER'] as const;
export type DisciplineTab = typeof DISCIPLINE_TABS[number];

export const DISCIPLINE_TAB_LABELS: Record<DisciplineTab, string> = {
  CIVIL: 'Civil', STRUCTURAL: 'Structural', ARCHITECTURAL: 'Architectural', MEP: 'MEP', ID: 'ID', OTHER: 'Other',
};

export const CONTRACTOR_PARTY_TYPES = ['main_contractor', 'subcontractor'] as const;
export type ContractorPartyType = typeof CONTRACTOR_PARTY_TYPES[number];

export interface DocumentCategoryRule {
  label: string;
  // The discipline tabs shown for the category, in order. Site Drawings also show "Other" when a drawing's
  // discipline code is not recognised, so no drawing is ever hidden.
  disciplines: readonly DisciplineTab[];
  // Whether a contractor is part of the document's identity (required on every document of the category).
  requiresContractor: boolean;
  // The contractor's party type, fixed by the category; null = chosen per document (Method Statements:
  // submission type Main Contractor or Subcontractor) or not applicable (Site Drawings).
  fixedPartyType: ContractorPartyType | null;
}

export const DOCUMENT_CATEGORY_RULES: Record<DocumentCategory, DocumentCategoryRule> = {
  SITE_DRAWING: { label: 'Site Drawings', disciplines: ['CIVIL', 'STRUCTURAL', 'ARCHITECTURAL', 'MEP', 'ID'], requiresContractor: false, fixedPartyType: null },
  MAIN_CONTRACTOR_MATERIAL: { label: 'Main Contractor Materials', disciplines: ['CIVIL', 'MEP'], requiresContractor: true, fixedPartyType: 'main_contractor' },
  SUBCONTRACTOR_MATERIAL: { label: 'Subcontractor Materials', disciplines: ['CIVIL', 'MEP'], requiresContractor: true, fixedPartyType: 'subcontractor' },
  MAIN_CONTRACTOR_CALCULATION: { label: 'Main Contractor Calculations', disciplines: ['STRUCTURAL', 'MEP'], requiresContractor: true, fixedPartyType: 'main_contractor' },
  SUBCONTRACTOR_CALCULATION: { label: 'Subcontractor Calculations', disciplines: ['STRUCTURAL', 'MEP'], requiresContractor: true, fixedPartyType: 'subcontractor' },
  METHOD_STATEMENT: { label: 'Method Statements', disciplines: ['CIVIL', 'MEP'], requiresContractor: true, fixedPartyType: null },
};

// File types a document of each category may be uploaded as (approved 22 Dec 2026). Site Drawings stay PDF only:
// the drawing stamp, the superseded watermark and title-block reading all need a PDF. Every other category also
// takes Word, Excel and PowerPoint. The upload form, the API and the viewer all read this one table.
export const OFFICE_DOCUMENT_EXTENSIONS = ['docx', 'xlsx', 'pptx'] as const;
export const DOCUMENT_UPLOAD_EXTENSIONS: Record<DocumentCategory, readonly string[]> = {
  SITE_DRAWING: ['pdf'],
  MAIN_CONTRACTOR_MATERIAL: ['pdf', ...OFFICE_DOCUMENT_EXTENSIONS],
  SUBCONTRACTOR_MATERIAL: ['pdf', ...OFFICE_DOCUMENT_EXTENSIONS],
  MAIN_CONTRACTOR_CALCULATION: ['pdf', ...OFFICE_DOCUMENT_EXTENSIONS],
  SUBCONTRACTOR_CALCULATION: ['pdf', ...OFFICE_DOCUMENT_EXTENSIONS],
  METHOD_STATEMENT: ['pdf', ...OFFICE_DOCUMENT_EXTENSIONS],
};
export const DOCUMENT_UPLOAD_CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export function allowedUploadExtensions(category: DocumentCategory | null | undefined): readonly string[] {
  return DOCUMENT_UPLOAD_EXTENSIONS[category ?? DEFAULT_DOCUMENT_CATEGORY];
}
/** Lower-case extension of a file name or storage key, '' if none. */
export function fileExtensionOf(nameOrKey: string | null | undefined): string {
  const base = (nameOrKey ?? '').split(/[?#]/)[0].split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function isDocumentCategory(v: unknown): v is DocumentCategory {
  return typeof v === 'string' && (DOCUMENT_CATEGORIES as readonly string[]).includes(v);
}

// Discipline codes (as printed in drawing numbers, e.g. ...-SD-CW-...) and words that map to each tab.
// Matching is on the trimmed, upper-cased value. Anything else is OTHER: shown under the "Other" tab, never hidden.
export const DISCIPLINE_TAB_CODES: Record<Exclude<DisciplineTab, 'OTHER'>, readonly string[]> = {
  CIVIL: ['CW', 'CV', 'CI', 'CIV', 'CL', 'C', 'CIVIL'],
  STRUCTURAL: ['ST', 'STR', 'SE', 'S', 'STRUCTURAL', 'STRUCTURE'],
  ARCHITECTURAL: ['AR', 'ARC', 'ARCH', 'A', 'ARCHITECTURAL', 'ARCHITECTURE'],
  MEP: ['MEP', 'ME', 'MP', 'EL', 'ELE', 'ELV', 'PL', 'PH', 'HV', 'HVAC', 'FF', 'FP', 'FA', 'M', 'E', 'P', 'MECHANICAL', 'ELECTRICAL', 'PLUMBING'],
  ID: ['ID', 'IN', 'INT', 'INTERIOR', 'INTERIOR DESIGN'],
};

// The tab a stored discipline (or, when none is stored, the code in the drawing number) belongs to.
// Mirrors site_document_discipline_tab() in migration 131. Stored values are never rewritten.
export function disciplineTabFor(discipline: string | null | undefined, drawingNumber?: string | null): DisciplineTab {
  let raw = (discipline ?? '').trim();
  if (!raw) {
    const m = /(?:^|-)SD-([A-Za-z]{2,3})(?:-|$)/i.exec((drawingNumber ?? '').trim());
    raw = m ? m[1] : '';
  }
  const code = raw.replace(/\s+/g, ' ').toUpperCase();
  if (!code) return 'OTHER';
  for (const tab of Object.keys(DISCIPLINE_TAB_CODES) as Exclude<DisciplineTab, 'OTHER'>[]) {
    if (DISCIPLINE_TAB_CODES[tab].includes(code)) return tab;
  }
  return 'OTHER';
}

// The contractor party a document of this category must have; for Method Statements, its submission type.
export function contractorPartyFor(category: DocumentCategory, submissionType?: ContractorPartyType | null): ContractorPartyType | null {
  const rule = DOCUMENT_CATEGORY_RULES[category];
  if (!rule.requiresContractor) return null;
  return rule.fixedPartyType ?? submissionType ?? null;
}

export interface ProjectContractor {
  id: string;
  projectId: string;
  partyType: ContractorPartyType;
  // For a contractor linked to project settings, the name is read from there (one source of contractor information).
  name: string;
  // Set when the contractor is the main contractor / subcontractor record held in project settings.
  projectOrganizationId: string | null;
  isActive: boolean;
  deactivatedAt: string | null;
  documentCount: number;
  createdAt: string;
}

export interface DocumentHubCounts {
  // Document counts per category and discipline tab for the selected project (tab badges).
  categories: Record<DocumentCategory, { total: number; disciplines: Partial<Record<DisciplineTab, number>> }>;
  // Site Drawings split by who submitted them (22 Dec 2026). A drawing with no party stored counts as Main Contractor.
  siteDrawingParties?: Record<ContractorPartyType, { total: number; disciplines: Partial<Record<DisciplineTab, number>> }>;
}

/** The party a Site Drawing belongs to: only 'subcontractor' is stored; nothing stored (including imports) = main contractor. */
export function siteDrawingPartyOf(stored: string | null | undefined): ContractorPartyType {
  return stored === 'subcontractor' ? 'subcontractor' : 'main_contractor';
}
