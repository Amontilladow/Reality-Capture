import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../../database/database.service';
import type { SiteDrawingAdapterRegistry } from './adapters/site-drawing-adapter-registry';
import type { SiteDrawingRevisionRow, SiteDrawingRow } from './site-drawing-rows';

// The "not stored locally" branch of file delivery and re-extraction: resolves the revision's own
// drawing (for its sourceProvider + sourceFileId) and asks that
// provider's adapter for a short-lived URL to the file itself
// (revision.sourceRevisionId, when set, asks for that specific
// historical version rather than the current one; see
// DrawingSourceAdapter's own comment).
export async function getAuthorizedFileFromSource(
  db: DatabaseService, adapters: SiteDrawingAdapterRegistry, companyId: string, projectId: string, revision: SiteDrawingRevisionRow,
): Promise<{ url: string; expiresInSeconds: number }> {
  const [drawing] = await db.withTenant(companyId, sql => sql<SiteDrawingRow[]>`
    SELECT * FROM site_drawings WHERE id = ${revision.drawingId} AND project_id = ${projectId}
  `);
  if (!drawing) throw new NotFoundException(`Drawing ${revision.drawingId} not found.`);

  const adapter = adapters.resolve(drawing.sourceProvider);
  if (!adapter?.getAuthorizedFile) {
    throw new BadRequestException('This revision has no locally stored file and its source does not support a proxied download — open it at the source instead.');
  }
  return adapter.getAuthorizedFile(companyId, projectId, drawing.sourceFileId, revision.sourceRevisionId ?? undefined);
}
