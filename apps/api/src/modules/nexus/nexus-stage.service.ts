// Stage marks on model elements and the share table. Marks are closed, never deleted, so their history is kept.
import { BadRequestException, Injectable } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import { NEXUS_SHARE_GROUPS, NEXUS_STAGES, type NexusShareGroup, type NexusShareTable, type NexusStage, type NexusStages } from '@engineeringos/types';
import { asJson, DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { NexusBimService } from './nexus-bim.service';
import { chunks, lockProject } from './nexus-common';
import { DEFAULT_SHARES, earnedFraction, type Mark } from './qs/stages';

type Caller = { id: string; companyId: string; companyRole: string };

@Injectable()
export class NexusStageService {
  constructor(private readonly db: DatabaseService, private readonly bim: NexusBimService) {}

  async shareTable(sql: TransactionSql, projectId: string): Promise<NexusShareTable> {
    const rows = await sql<{ groupKey: NexusShareGroup; shares: NexusShareTable['slab'] }[]>`
      SELECT group_key, shares FROM nexus_stage_shares WHERE project_id = ${projectId}`;
    return Object.assign({ ...DEFAULT_SHARES }, Object.fromEntries(rows.map((r) => [r.groupKey, r.shares])));
  }

  getShares(companyId: string, projectId: string): Promise<NexusShareTable> {
    return this.db.withTenant(companyId, (sql) => this.shareTable(sql, projectId));
  }

  async setShares(companyId: string, projectId: string, userId: string, group: NexusShareGroup, shares: Partial<Record<NexusStage, number>>) {
    await assertProjectInCompany(this.db, companyId, projectId);
    if (!NEXUS_SHARE_GROUPS.includes(group)) throw new BadRequestException('Unknown row.');
    const stages = Object.keys(DEFAULT_SHARES[group]) as NexusStage[];
    const values = stages.map((s) => shares[s]);
    if (Object.keys(shares).length !== stages.length || values.some((v) => typeof v !== 'number' || v < 0 || v > 100)
      || Math.abs(values.reduce<number>((n, v) => n + (v ?? 0), 0) - 100) > 0.001) {
      throw new BadRequestException(`Give ${stages.join(', ')} as percentages adding to 100.`);
    }
    await this.db.withTenant(companyId, (sql) => sql`
      INSERT INTO nexus_stage_shares (company_id, project_id, group_key, shares, updated_by)
      VALUES (${companyId}, ${projectId}, ${group}, ${sql.json(asJson(shares))}, ${userId})
      ON CONFLICT (project_id, group_key) DO UPDATE SET shares = EXCLUDED.shares, updated_by = EXCLUDED.updated_by, updated_at = NOW()`);
    return { saved: true };
  }

  async marks(sql: TransactionSql, projectId: string, seriesId: string | null) {
    return sql<Array<Mark & { seriesId: string; ifcGuid: string; verified: boolean }>>`
      SELECT series_id, ifc_guid, stage, to_char(done_on, 'YYYY-MM-DD') AS done_on, part_pct, (verified_at IS NOT NULL) AS verified
      FROM nexus_element_stages
      WHERE project_id = ${projectId} AND removed_at IS NULL ${seriesId ? sql`AND series_id = ${seriesId}` : sql``}`;
  }

  /** The marks of one model, and for each linked activity how far its elements have got. */
  async list(companyId: string, projectId: string, modelId: string): Promise<NexusStages> {
    return this.db.withTenant(companyId, async (sql) => {
      const model = await this.bim.model(sql, projectId, modelId);
      const marks = await this.marks(sql, projectId, model.seriesId);
      const shares = await this.shareTable(sql, projectId);
      const linked = await sql<{ code: string; name: string; ifcGuid: string; ifcType: string | null }[]>`
        SELECT l.activity_code AS code, COALESCE(a.name, l.activity_code) AS name, l.ifc_guid, e.ifc_type
        FROM nexus_activity_links l
        LEFT JOIN bim_elements e ON e.model_id = ${modelId} AND e.ifc_guid = l.ifc_guid
        LEFT JOIN LATERAL (
          SELECT a.name FROM nexus_activities a JOIN nexus_schedule_revisions r ON r.id = a.revision_id
          WHERE r.project_id = l.project_id AND a.code = l.activity_code ORDER BY r.revision_no DESC LIMIT 1
        ) a ON true
        WHERE l.project_id = ${projectId} AND l.series_id = ${model.seriesId} AND l.removed_at IS NULL
        ORDER BY l.activity_code`;
      const byGuid = new Map<string, typeof marks[number][]>();
      for (const m of marks) (byGuid.get(m.ifcGuid) ?? byGuid.set(m.ifcGuid, []).get(m.ifcGuid)!).push(m);
      const activities = [...new Set(linked.map((l) => l.code))].map((code) => {
        const own = linked.filter((l) => l.code === code);
        const earned = own.map((l) => earnedFraction(l.ifcType, byGuid.get(l.ifcGuid) ?? [], shares));
        const dates = own.flatMap((l) => (byGuid.get(l.ifcGuid) ?? []).map((m) => m.doneOn)).sort();
        return { code, name: own[0].name, startedOn: dates[0] ?? null, lastOn: dates.at(-1) ?? null, elements: own.length, marked: earned.filter((e) => e > 0).length, pct: Math.round((earned.reduce((n, e) => n + e, 0) / own.length) * 100) };
      });
      return { marks: marks.map(({ seriesId: _s, ...m }) => m), activities };
    });
  }

  /** Marks a stage done (or undoes it) on the selected elements. */
  async mark(companyId: string, projectId: string, userId: string, dto: { modelId: string; guids: string[]; stage: NexusStage; doneOn: string; partPct?: number; remove?: boolean }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    if (!NEXUS_STAGES.includes(dto.stage)) throw new BadRequestException('Unknown stage.');
    // One day of slack for time zones ahead of UTC.
    if (dto.doneOn > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw new BadRequestException('Work cannot be dated in the future.');
    const wanted = [...new Set(dto.guids)];
    const part = dto.partPct ?? 100;
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const model = await this.bim.model(sql, projectId, dto.modelId);
      // Shapes drawn in the model that are not building elements are left out.
      const found = await sql<{ ifcGuid: string }[]>`SELECT ifc_guid FROM bim_elements WHERE model_id = ${dto.modelId} AND ifc_guid IN ${sql(wanted)}`;
      const guids = found.map((f) => f.ifcGuid);
      if (!guids.length) throw new BadRequestException('None of these are building elements of this model.');
      // Replacing a mark closes the old one; an identical mark is left alone, with its verification.
      const closed = await sql`
        UPDATE nexus_element_stages SET removed_at = NOW(), removed_by = ${userId}
        WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND stage = ${dto.stage} AND removed_at IS NULL AND ifc_guid IN ${sql(guids)}
          ${dto.remove ? sql`` : sql`AND (part_pct <> ${part} OR done_on <> ${dto.doneOn})`}
        RETURNING id`;
      if (dto.remove) return { marked: 0, removed: closed.length };
      let marked = 0;
      for (const part_ of chunks(guids)) {
        const rows = await sql`
          INSERT INTO nexus_element_stages (company_id, project_id, series_id, ifc_guid, stage, done_on, part_pct, created_by)
          SELECT ${companyId}::uuid, ${projectId}::uuid, ${model.seriesId}::uuid, g, ${dto.stage}::text, ${dto.doneOn}::date, ${part}::int, ${userId}::uuid
          FROM unnest(${part_}::text[]) AS g
          ON CONFLICT DO NOTHING RETURNING id`;
        marked += rows.length;
      }
      return { marked, removed: 0 };
    });
  }

  /** Releases pending marks for payment. Your own marks need a second person, unless you are a company super admin. */
  async verify(user: Caller, projectId: string, modelId: string) {
    return this.db.withTenant(user.companyId, async (sql) => {
      await lockProject(sql, projectId);
      const model = await this.bim.model(sql, projectId, modelId);
      const all = user.companyRole === 'super_admin';
      const done = await sql`
        UPDATE nexus_element_stages SET verified_at = NOW(), verified_by = ${user.id}
        WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND removed_at IS NULL AND verified_at IS NULL
          ${all ? sql`` : sql`AND created_by IS DISTINCT FROM ${user.id}`}
        RETURNING id`;
      const [{ n }] = await sql`
        SELECT COUNT(*)::int AS n FROM nexus_element_stages
        WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND removed_at IS NULL AND verified_at IS NULL`;
      return { verified: done.length, leftForSomeoneElse: n as number };
    });
  }
}
