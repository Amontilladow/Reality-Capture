import { ConflictException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import type { DocumentCategory } from '@engineeringos/types';

// Drawing Number is a unique identifier within a project's drawing register,
// regardless of revision or source (upload, ZIP import, SharePoint/Procore
// sync, manual correction). This module is the ONE definition of "same
// number" and the ONE guard every write path calls, so the paths cannot
// drift apart again.
//
// Scope: project. site_drawings carries company_id + project_id and every
// existing check/index is project-scoped; two projects (or two companies)
// legitimately reuse numbers like "A-001", so uniqueness is NOT global.
//
// Normalisation: collapse whitespace runs, trim, case-insensitive. The SQL
// form (DRAWING_NUMBER_NORMALIZED_SQL) must stay identical to this function
// and to migration 114's index expression:
//   lower(btrim(regexp_replace(drawing_number, DRAWING_NUMBER_WS_PATTERN, ' ', 'g')))
//
// PostgreSQL's \s does not match NBSP, U+2003, U+FEFF and the other Unicode
// spaces that JavaScript's \s does, so the SQL side spells the class out
// (DRAWING_NUMBER_WS_PATTERN = JS \s exactly). Every lookup also normalises
// the INCOMING value in SQL with the same expression, so app and database can
// never disagree about two spellings (lower() included, which is
// locale-dependent in PostgreSQL).
export const DRAWING_NUMBER_WS_PATTERN = '[\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+';
export function normalizeDrawingNumber(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

export const DUPLICATE_DRAWING_NUMBER_CONSTRAINT = 'site_drawings_project_number_unique';
// Migration 131: identity of every Projects Documents Hub category other than Site Drawings.
export const DUPLICATE_DOCUMENT_IDENTITY_CONSTRAINT = 'site_documents_identity_unique';

// ── Document identity scope (Projects Documents Hub, migration 131) ────────
// SITE_DRAWING: project + number (the rule above, unchanged).
// Every other category: project + category + contractor + number. Discipline is NOT part of identity.
export interface DocumentIdentityScope {
  documentCategory: DocumentCategory;
  // Required (non-null) for every category except SITE_DRAWING, where it is always null.
  contractorId: string | null;
}
export const SITE_DRAWING_SCOPE: DocumentIdentityScope = Object.freeze({ documentCategory: 'SITE_DRAWING', contractorId: null });

// The advisory-lock key. Site Drawings keep migration 114's key, byte for byte, so the database trigger and every
// existing path still serialise on the same lock; the other categories use migration 131's key.
export function documentLockKey(projectId: string, normalizedNumber: string, scope: DocumentIdentityScope): string {
  if (scope.documentCategory === 'SITE_DRAWING') return `${projectId}|drawing-number|${normalizedNumber}`;
  return `${projectId}|document-number|${scope.documentCategory}|${scope.contractorId ?? ''}|${normalizedNumber}`;
}

// SQL condition selecting the rows that share an identity scope (used with "project_id = ..." and the number key).
// Rows sharing an identity scope are selected with plain parameters (no SQL fragments), written inline as:
//   document_category = ${scope.documentCategory} AND contractor_id IS NOT DISTINCT FROM ${scope.contractorId}::uuid
// Site Drawings always have a NULL contractor and every other category a non-NULL one (database CHECK), so this
// one condition is exact for both.

export class DuplicateDocumentNumberException extends ConflictException {
  constructor(readonly attempted: string, readonly existing: ExistingDrawingRef) {
    super({
      statusCode: 409, error: 'Conflict', code: 'DUPLICATE_DOCUMENT_NUMBER',
      message: `Document number "${attempted.trim()}" already exists for this contractor in this category as "${existing.drawingNumber}" (${existing.drawingTitle}). `
        + 'Nothing was added or replaced. To issue a new revision of that document, use "Add Revision" on it.',
      drawingNumber: attempted.trim(), existingDrawingId: existing.id,
    });
  }
}

export interface ExistingDrawingRef { id: string; drawingNumber: string; drawingTitle: string }

export function duplicateDrawingNumberMessage(attempted: string, existing: { drawingNumber: string; drawingTitle: string }): string {
  return `Drawing number "${attempted.trim()}" already exists in this project's register as "${existing.drawingNumber}" (${existing.drawingTitle}). `
    + 'A drawing number must be unique regardless of revision: nothing was added or replaced. '
    + 'To issue a new revision of that drawing, use "Add Revision" on it.';
}

export class DuplicateDrawingNumberException extends ConflictException {
  constructor(readonly attempted: string, readonly existing: ExistingDrawingRef) {
    super({
      statusCode: 409, error: 'Conflict', code: 'DUPLICATE_DRAWING_NUMBER',
      message: duplicateDrawingNumberMessage(attempted, existing),
      drawingNumber: attempted.trim(), existingDrawingId: existing.id,
    });
  }
}

// Serialises concurrent claims of the same normalised number in a project
// (advisory lock held to the end of the caller's transaction), then rejects
// if a DIFFERENT drawing already holds it. Two requests racing with "A-001"
// and "a-001 " therefore queue on the lock; the second sees the first's
// committed row and is rejected instead of inserting a duplicate. Must run
// inside the same transaction as the INSERT/UPDATE it protects. Works before
// migration 114 is applied; the migration adds the database-level backstop.
// Lock only. Paths that LOOK UP the holder of a number and then decide what
// to do (the sync service attaches a revision to the existing drawing rather
// than rejecting) take this lock BEFORE the lookup, so two racing writers
// serialise and the loser sees the winner's committed row.
export async function lockDrawingNumber(
  sql: TransactionSql, projectId: string, drawingNumber: string, scope: DocumentIdentityScope = SITE_DRAWING_SCOPE,
): Promise<string> {
  const normalized = normalizeDrawingNumber(drawingNumber);
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${documentLockKey(projectId, normalized, scope)}, 0))`;
  return normalized;
}

export async function claimDrawingNumber(
  sql: TransactionSql, projectId: string, drawingNumber: string, excludeDrawingId?: string, scope: DocumentIdentityScope = SITE_DRAWING_SCOPE,
): Promise<void> {
  await lockDrawingNumber(sql, projectId, drawingNumber, scope);
  const [existing] = await sql<ExistingDrawingRef[]>`
    SELECT id, drawing_number, drawing_title FROM site_drawings
    WHERE project_id = ${projectId}
      AND document_category = ${scope.documentCategory} AND contractor_id IS NOT DISTINCT FROM ${scope.contractorId}::uuid
      AND lower(btrim(regexp_replace(drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
        = lower(btrim(regexp_replace(${drawingNumber}::text, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
      AND (${excludeDrawingId ?? null}::uuid IS NULL OR id <> ${excludeDrawingId ?? null}::uuid)
    LIMIT 1
  `;
  if (existing) {
    if (scope.documentCategory === 'SITE_DRAWING') throw new DuplicateDrawingNumberException(drawingNumber, existing);
    throw new DuplicateDocumentNumberException(drawingNumber, existing);
  }
}

// The DB backstop (unique index / trigger from migration 114) raises 23505
// naming DUPLICATE_DRAWING_NUMBER_CONSTRAINT if a path ever bypasses
// claimDrawingNumber(); translate it into the same actionable 409.
export function rethrowAsDuplicateDrawingNumber(err: unknown, attempted: string): never {
  const e = err as { code?: string; constraint_name?: string; constraint?: string } | null;
  const constraint = e ? (e.constraint_name ?? e.constraint) : undefined;
  if (e && e.code === '23505' && constraint === DUPLICATE_DRAWING_NUMBER_CONSTRAINT) {
    throw new ConflictException({
      statusCode: 409, error: 'Conflict', code: 'DUPLICATE_DRAWING_NUMBER',
      message: `Drawing number "${attempted.trim()}" already exists in this project's register. A drawing number must be unique regardless of revision: nothing was added or replaced.`,
      drawingNumber: attempted.trim(),
    });
  }
  if (e && e.code === '23505' && constraint === DUPLICATE_DOCUMENT_IDENTITY_CONSTRAINT) {
    throw new ConflictException({
      statusCode: 409, error: 'Conflict', code: 'DUPLICATE_DOCUMENT_NUMBER',
      message: `Document number "${attempted.trim()}" already exists for this contractor in this category. Nothing was added or replaced: `
        + 'two uploads of the same document arrived at once, or the number is already registered. Use "Add Revision" on the existing document.',
      drawingNumber: attempted.trim(),
    });
  }
  throw err;
}
