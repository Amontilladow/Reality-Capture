import { NotFoundException } from '@nestjs/common';
import type { DatabaseService } from './database.service';

/**
 * Throws 404 unless the project exists in the caller's company. Runs under the
 * tenant's RLS context, so a project in another company is indistinguishable
 * from one that does not exist.
 */
export async function assertProjectInCompany(
  db: Pick<DatabaseService, 'withTenant'>,
  companyId: string,
  projectId: string,
): Promise<void> {
  const [project] = await db.withTenant(companyId, sql => sql`
    SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
  `);
  if (!project) throw new NotFoundException(`Project ${projectId} not found.`);
}
