import { Controller, Get, Query, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AllProjectsRoleGuard } from '../../common/guards/all-projects-role.guard';
import { RequireFeature } from '../../common/decorators/require-feature.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';

@ApiTags('audit')
@ApiBearerAuth()
// Phase 2 (owner decision 3 Dec 2026): both routes admit exactly the all-projects management roles
// (see AllProjectsRoleGuard), not a minimum role weight.
@UseGuards(AllProjectsRoleGuard)
@Controller('audit')
export class AuditController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @RequireFeature('auditExport')
  @ApiOperation({ summary: 'List audit log entries for the company' })
  async findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = 1,
    @Query('perPage') perPage = 50,
    @Query('action') action?: string,
    @Query('resourceType') resourceType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const offset = (page - 1) * perPage;
    // withTenant required: audit_log carries the tenant_isolation RLS policy. A plain
    // this.db.query() never sets app.current_company_id, so this always returns 0 rows.
    const rows = await this.db.withTenant(user.companyId, sql => sql`
      SELECT *, COUNT(*) OVER() AS full_count
      FROM audit_log
      WHERE company_id = ${user.companyId}
        AND (${action ?? null}::text IS NULL OR action = ${action ?? null})
        AND (${resourceType ?? null}::text IS NULL OR resource_type = ${resourceType ?? null})
        AND (${from ?? null}::timestamptz IS NULL OR occurred_at >= ${from ?? null}::timestamptz)
        AND (${to ?? null}::timestamptz IS NULL OR occurred_at <= ${to ?? null}::timestamptz)
      ORDER BY occurred_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);
    return listEnvelope(this.db.paginate(rows, Number(page), Number(perPage)));
  }

  // Phase 2: this route previously had no role restriction and sat outside ProjectAccessGuard's
  // route pattern, so any authenticated company user could read any project's audit log.
  // Now covered by ProjectAccessGuard (singular "/project/" pattern) and restricted to the same
  // all-projects roles as the company-wide audit list above.
  @Get('project/:projectId')
  @ApiOperation({ summary: 'Audit log for a specific project' })
  async forProject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId') projectId: string,
    @Query('page') page = 1,
    @Query('perPage') perPage = 50,
  ) {
    const offset = (page - 1) * perPage;
    // withTenant required; see findAll() above.
    const rows = await this.db.withTenant(user.companyId, sql => sql`
      SELECT *, COUNT(*) OVER() AS full_count
      FROM audit_log
      WHERE company_id = ${user.companyId} AND project_id = ${projectId}
      ORDER BY occurred_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);
    return listEnvelope(this.db.paginate(rows, Number(page), Number(perPage)));
  }
}

// Same list envelope as every other paginated endpoint: total and totalPages
// from the COUNT(*) OVER() column, which is then dropped from each row.
function listEnvelope<T extends { fullCount?: unknown }>(p: { data: T[]; page: number; perPage: number; total: number; totalPages: number }) {
  const data = p.data.map(({ fullCount: _fullCount, ...row }) => row);
  return { data, meta: { page: p.page, perPage: p.perPage, total: p.total, totalPages: p.totalPages }, error: null };
}
