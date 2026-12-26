import { ConflictException, HttpException, type Logger } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import { dbConflict } from '../../common/filters/global-exception.filter';

// A pin (a `locations` row) must always have a place: a level, a floor-plan
// position (drawing_id) or a BIM element (locations_has_a_place_check,
// migrations 005/010). Its drawing_id and element_id are ON DELETE SET NULL,
// so deleting the drawing or BIM model a pin sits on used to try to leave it
// with no place at all, and Postgres refused the whole delete with a check
// violation that reached the user as "An unexpected error occurred."
//
// Call this inside the delete's own transaction, before the DELETE:
//   1. a pin that is about to lose its only place keeps the level of the
//      drawing/element it sat on, when that has one;
//   2. a pin left with nowhere to be is removed; its issues, snags, captures
//      and timeline entries survive unplaced (their location_id is
//      ON DELETE SET NULL), the same as deleting the pin by hand;
//   3. if a QA/QC record still points at such a pin (qaqc_records.location_id
//      has no ON DELETE clause, on purpose), the delete is refused with a
//      plain 409 saying why, instead of silently rewriting the QA/QC record;
//   4. the same if a document is linked to such a pin: document_links.location_id
//      is ON DELETE CASCADE, so removing the pin would silently drop the link.
export type PinAnchor =
  | { kind: 'drawing'; drawingId: string }
  | { kind: 'model'; modelId: string };

export async function releasePinsLosingTheirPlace(
  sql: TransactionSql, companyId: string, anchor: PinAnchor, noun: string,
): Promise<{ moved: number; removed: number }> {
  let moved: number;
  let orphans: { id: string }[];
  // Lock the pins first: a record being attached to one right now holds a lock on it, so this waits
  // for it and the checks below then see it.
  if (anchor.kind === 'drawing') {
    await sql`SELECT id FROM locations WHERE drawing_id = ${anchor.drawingId} AND company_id = ${companyId} FOR UPDATE`;
    moved = (await sql`
      UPDATE locations l SET level_id = d.level_id
      FROM drawings d
      WHERE d.id = ${anchor.drawingId} AND d.company_id = ${companyId}
        AND l.drawing_id = d.id AND l.company_id = ${companyId}
        AND l.level_id IS NULL AND l.element_id IS NULL AND d.level_id IS NOT NULL
    `).count;
    orphans = await sql<{ id: string }[]>`
      SELECT id FROM locations
      WHERE drawing_id = ${anchor.drawingId} AND company_id = ${companyId}
        AND level_id IS NULL AND element_id IS NULL
    `;
  } else {
    await sql`
      SELECT l.id FROM locations l JOIN bim_elements e ON e.id = l.element_id
      WHERE e.model_id = ${anchor.modelId} AND l.company_id = ${companyId} FOR UPDATE OF l
    `;
    moved = (await sql`
      UPDATE locations l SET level_id = e.level_id
      FROM bim_elements e
      WHERE e.model_id = ${anchor.modelId} AND e.company_id = ${companyId}
        AND l.element_id = e.id AND l.company_id = ${companyId}
        AND l.level_id IS NULL AND l.drawing_id IS NULL AND e.level_id IS NOT NULL
    `).count;
    orphans = await sql<{ id: string }[]>`
      SELECT l.id FROM locations l
      JOIN bim_elements e ON e.id = l.element_id
      WHERE e.model_id = ${anchor.modelId} AND e.company_id = ${companyId}
        AND l.company_id = ${companyId}
        AND l.level_id IS NULL AND l.drawing_id IS NULL
    `;
  }
  if (orphans.length === 0) return { moved, removed: 0 };

  const ids = orphans.map(o => o.id);
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM qaqc_records WHERE location_id = ANY(${ids}::uuid[])
  `;
  if (n > 0) {
    throw new ConflictException({
      code: 'PINNED_QAQC_RECORDS',
      message: `This ${noun} can't be deleted because ${n} QA/QC record${n === 1 ? ' is' : 's are'} pinned on it. Move ${n === 1 ? 'that record' : 'those records'} to another location or delete ${n === 1 ? 'it' : 'them'} first.`,
    });
  }
  const [{ n: links }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM document_links WHERE location_id = ANY(${ids}::uuid[])
  `;
  if (links > 0) {
    throw new ConflictException({
      code: 'PINNED_DOCUMENT_LINKS',
      message: `This ${noun} can't be deleted because ${links} document link${links === 1 ? ' is' : 's are'} on its pins. Remove ${links === 1 ? 'that link' : 'those links'} first.`,
    });
  }
  const removed = (await sql`DELETE FROM locations WHERE id = ANY(${ids}::uuid[]) AND company_id = ${companyId}`).count;
  return { moved, removed };
}

// One line per item a bulk delete couldn't remove, so the page can say why
// instead of quietly dropping it (bulk delete used to count failures only).
export interface BulkDeleteFailure { id: string; reason: string }

export function bulkDeleteFailure(id: string, err: unknown, logger: Pick<Logger, 'error'>): BulkDeleteFailure {
  const known = err instanceof HttpException ? err : dbConflict(err);
  if (known) return { id, reason: known.message };
  logger.error(`Bulk delete failed for ${id}`, err instanceof Error ? err.stack : String(err));
  return { id, reason: 'Unexpected error; see server logs.' };
}
