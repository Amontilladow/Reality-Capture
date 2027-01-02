import { Injectable } from '@nestjs/common';
import { defaultAccess, outsideSlotOfRole, type AuthenticatedUser, type MyModuleAccess, type OutsideSlot } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';

@Injectable()
export class ExternalAccessService {
  constructor(private readonly db: DatabaseService) {}

  /** What an outside party may reach on this project; null for the main contractor's own people. */
  async forUser(user: Pick<AuthenticatedUser, 'id' | 'companyId' | 'companyRole'>, projectId: string): Promise<MyModuleAccess | null> {
    if (user.companyRole === 'super_admin') return null;
    // Their assigned slot wins over their position's party; a subcontractor project member is one too.
    const [row] = await this.db.withTenant(user.companyId, (sql) => sql`
      WITH me AS (
        SELECT COALESCE(
          (SELECT NULLIF(slot, 'main_contractor') FROM project_organization_members WHERE project_id = ${projectId} AND user_id = ${user.id}),
          (SELECT 'subcontractor' FROM project_members WHERE project_id = ${projectId} AND user_id = ${user.id} AND role = 'subcontractor')
        ) AS slot
      )
      SELECT me.slot, o.module_access FROM me
      LEFT JOIN project_organizations o ON o.project_id = ${projectId} AND o.slot = COALESCE(me.slot, ${outsideSlotOfRole(user.companyRole) ?? null})
    `);
    const slot = (row?.slot as OutsideSlot | null) ?? outsideSlotOfRole(user.companyRole);
    if (!slot) return null;
    return { slot, modules: (row?.moduleAccess as MyModuleAccess['modules'] | null) ?? defaultAccess(slot) };
  }
}
