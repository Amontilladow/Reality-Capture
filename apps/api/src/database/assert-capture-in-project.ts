import { NotFoundException } from '@nestjs/common';
import type { DatabaseService } from './database.service';

/**
 * Throws 404 unless the capture exists in this project of the caller's company (captures carries
 * project_id). Used wherever a capture id that is not the route's own resource is referenced: a linked
 * or pinned capture, a hotspot's target, a BIM status/zone history entry. Runs under the tenant's RLS
 * context, so a capture in another company is indistinguishable from one that does not exist.
 */
export async function assertCaptureInProject(
  db: Pick<DatabaseService, 'withTenant'>,
  companyId: string,
  projectId: string,
  captureId: string,
  notFoundMessage = 'Capture not found.',
): Promise<void> {
  const [row] = await db.withTenant(companyId, sql => sql`
    SELECT 1 FROM captures WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
  `);
  if (!row) throw new NotFoundException(notFoundMessage);
}
