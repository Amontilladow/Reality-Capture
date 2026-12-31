// Stage marks on model elements, stage lists and model disciplines. Marks are closed, never deleted, so their history is kept.
import { BadRequestException, Injectable } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import type { NexusDiscipline, NexusElementGroups, NexusStageDef, NexusStageGroup, NexusStages } from '@engineeringos/types';
import { asJson, DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { NexusBimService } from './nexus-bim.service';
import { chunks, lockProject } from './nexus-common';
import { classify, DEFAULT_GROUPS, earnedFraction, groupOf, withOverrides, type Mark } from './qs/stages';

type Caller = { id: string; companyId: string; companyRole: string };
type StoredMark = Mark & { seriesId: string; ifcGuid: string; verified: boolean };

@Injectable()
export class NexusStageService {
  constructor(private readonly db: DatabaseService, private readonly bim: NexusBimService) {}

  async stageGroups(sql: TransactionSql, projectId: string): Promise<NexusStageGroup[]> {
    const rows = await sql<{ groupKey: string; shares: NexusStageDef[] }[]>`
      SELECT group_key, shares FROM nexus_stage_shares WHERE project_id = ${projectId}`;
    return withOverrides(rows);
  }

  getGroups(companyId: string, projectId: string): Promise<NexusStageGroup[]> {
    return this.db.withTenant(companyId, (sql) => this.stageGroups(sql, projectId));
  }

  /** Saves one list: names and shares can change, and stages can be added or removed. */
  async setGroup(companyId: string, projectId: string, userId: string, groupKey: string, stages: Array<{ key?: string; label: string; share: number }>) {
    await assertProjectInCompany(this.db, companyId, projectId);
    const starting = DEFAULT_GROUPS.find((g) => g.key === groupKey);
    if (!starting) throw new BadRequestException('Unknown stage list.');
    if (!stages.length || stages.length > 8) throw new BadRequestException('A list holds one to eight stages.');
    if (stages.some((s) => !s?.label?.trim() || s.label.length > 40 || typeof s.share !== 'number' || !(s.share >= 0 && s.share <= 100))
      || Math.abs(stages.reduce((n, s) => n + s.share, 0) - 100) > 0.001) {
      throw new BadRequestException('Each stage needs a name and a percentage, adding to 100.');
    }
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const current = (await this.stageGroups(sql, projectId)).find((g) => g.key === groupKey)!;
      const taken = new Set<string>();
      const saved = stages.map((s) => {
        // A renamed stage keeps its key, so work already marked still counts.
        let key = current.stages.find((c) => c.key === s.key)?.key;
        if (!key) {
          const base = s.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 16) || 'stage';
          key = base;
          for (let i = 2; taken.has(key) || current.stages.some((c) => c.key === key); i++) key = `${base}_${i}`;
        }
        if (taken.has(key)) throw new BadRequestException('A stage is listed twice.');
        taken.add(key);
        return { key, label: s.label.trim(), share: s.share };
      });
      const removed = current.stages.filter((c) => !taken.has(c.key));
      if (removed.length) {
        const [{ n }] = await sql`
          SELECT COUNT(*)::int AS n FROM nexus_element_stages
          WHERE project_id = ${projectId} AND removed_at IS NULL AND stage IN ${sql(removed.map((r) => r.key))}
            AND (group_key = ${groupKey} OR group_key IS NULL)`;
        if (n > 0) throw new BadRequestException(`Work is already marked as ${removed.map((r) => r.label).join(', ')}. Undo it before removing the stage.`);
      }
      await sql`
        INSERT INTO nexus_stage_shares (company_id, project_id, group_key, shares, updated_by)
        VALUES (${companyId}, ${projectId}, ${groupKey}, ${sql.json(asJson(saved))}, ${userId})
        ON CONFLICT (project_id, group_key) DO UPDATE SET shares = EXCLUDED.shares, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
      return { saved: true };
    });
  }

  async disciplines(sql: TransactionSql, projectId: string): Promise<Map<string, NexusDiscipline>> {
    const rows = await sql<{ seriesId: string; discipline: NexusDiscipline }[]>`
      SELECT series_id, discipline FROM nexus_model_disciplines WHERE project_id = ${projectId}`;
    return new Map(rows.map((r) => [r.seriesId, r.discipline]));
  }

  async setDiscipline(companyId: string, projectId: string, userId: string, modelId: string, discipline: NexusDiscipline) {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const model = await this.bim.model(sql, projectId, modelId);
      await sql`
        INSERT INTO nexus_model_disciplines (company_id, project_id, series_id, discipline, set_by)
        VALUES (${companyId}, ${projectId}, ${model.seriesId}, ${discipline}, ${userId})
        ON CONFLICT (project_id, series_id) DO UPDATE SET discipline = EXCLUDED.discipline, set_by = EXCLUDED.set_by, set_at = NOW()`;
      return { discipline };
    });
  }

  /** Each element's stage list. A model with no label yet is treated as structural. */
  async elementGroups(companyId: string, projectId: string, modelId: string): Promise<NexusElementGroups> {
    return this.db.withTenant(companyId, async (sql) => {
      const model = await this.bim.model(sql, projectId, modelId);
      const discipline = (await this.disciplines(sql, projectId)).get(model.seriesId) ?? 'structural';
      const rows = await sql<{ ifcGuid: string; ifcType: string | null; name: string | null }[]>`
        SELECT ifc_guid, ifc_type, ifc_name AS name FROM bim_elements WHERE model_id = ${modelId}`;
      return { discipline, elements: rows.map((e) => [e.ifcGuid, classify(discipline, e)] as [string, string]) };
    });
  }

  async marks(sql: TransactionSql, projectId: string): Promise<StoredMark[]> {
    return sql<StoredMark[]>`
      SELECT series_id, ifc_guid, stage, group_key, to_char(done_on, 'YYYY-MM-DD') AS done_on, part_pct, (verified_at IS NOT NULL) AS verified
      FROM nexus_element_stages WHERE project_id = ${projectId} AND removed_at IS NULL`;
  }

  /** The marks of one model, and for each activity linked to it how far its elements in every model have got. */
  async list(companyId: string, projectId: string, modelId: string): Promise<NexusStages> {
    return this.db.withTenant(companyId, async (sql) => {
      const model = await this.bim.model(sql, projectId, modelId);
      const current = new Map((await this.bim.models(sql, projectId)).filter((m) => m.isCurrent).map((m) => [m.seriesId, m.id]));
      const marks = await this.marks(sql, projectId);
      const groups = await this.stageGroups(sql, projectId);
      const linked = await sql<{ code: string; name: string; seriesId: string; ifcGuid: string }[]>`
        SELECT l.activity_code AS code, COALESCE(a.name, l.activity_code) AS name, l.series_id, l.ifc_guid
        FROM nexus_activity_links l
        LEFT JOIN LATERAL (
          SELECT a.name FROM nexus_activities a JOIN nexus_schedule_revisions r ON r.id = a.revision_id
          WHERE r.project_id = l.project_id AND a.code = l.activity_code ORDER BY r.revision_no DESC LIMIT 1
        ) a ON true
        WHERE l.project_id = ${projectId} AND l.removed_at IS NULL
          AND l.activity_code IN (SELECT activity_code FROM nexus_activity_links WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND removed_at IS NULL)
        ORDER BY l.activity_code`;
      const elements = new Map<string, { ifcType: string | null; name: string | null }>();
      const wanted = [...new Set([...linked, ...marks].map((l) => l.seriesId))].flatMap((s) => current.get(s) ?? []);
      if (wanted.length) {
        const guids = [...new Set([...linked, ...marks].map((l) => l.ifcGuid))];
        for (const part of chunks(guids)) {
          const rows = await sql<{ modelId: string; ifcGuid: string; ifcType: string | null; name: string | null }[]>`
            SELECT model_id, ifc_guid, ifc_type, ifc_name AS name FROM bim_elements WHERE model_id IN ${sql(wanted)} AND ifc_guid IN ${sql(part)}`;
          for (const r of rows) elements.set(`${r.modelId}|${r.ifcGuid}`, r);
        }
      }
      const elementOf = (l: { seriesId: string; ifcGuid: string }) => elements.get(`${current.get(l.seriesId)}|${l.ifcGuid}`) ?? { ifcType: null, name: null };
      const byElement = new Map<string, StoredMark[]>();
      for (const m of marks) {
        const key = `${m.seriesId}|${m.ifcGuid}`;
        (byElement.get(key) ?? byElement.set(key, []).get(key)!).push(m);
      }
      const activities = [...new Set(linked.map((l) => l.code))].map((code) => {
        const own = linked.filter((l) => l.code === code);
        const done = own.map((l) => byElement.get(`${l.seriesId}|${l.ifcGuid}`) ?? []);
        const earned = own.map((l, i) => earnedFraction(elementOf(l), done[i], groups));
        const dates = done.flat().map((m) => m.doneOn).sort();
        return {
          code, name: own[0].name, elements: own.length, marked: earned.filter((e) => e > 0).length,
          pct: Math.round((earned.reduce((n, e) => n + e, 0) / own.length) * 100), startedOn: dates[0] ?? null, lastOn: dates.at(-1) ?? null,
        };
      });
      return {
        marks: marks.filter((m) => m.seriesId === model.seriesId).map((m) => ({
          ifcGuid: m.ifcGuid, stage: m.stage, groupKey: groupOf(m, elementOf(m)), doneOn: m.doneOn, partPct: m.partPct, verified: m.verified,
        })),
        activities,
      };
    });
  }

  /** Marks a stage done (or undoes it) on the selected elements. */
  async mark(companyId: string, projectId: string, userId: string, dto: { modelId: string; guids: string[]; stage: string; groupKey: string; doneOn: string; partPct?: number; remove?: boolean }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    // One day of slack for time zones ahead of UTC.
    if (dto.doneOn > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw new BadRequestException('Work cannot be dated in the future.');
    const wanted = [...new Set(dto.guids)];
    const part = dto.partPct ?? 100;
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const model = await this.bim.model(sql, projectId, dto.modelId);
      const group = (await this.stageGroups(sql, projectId)).find((g) => g.key === dto.groupKey);
      if (!group?.stages.some((s) => s.key === dto.stage)) throw new BadRequestException('Unknown stage.');
      // Shapes drawn in the model that are not building elements are left out.
      const found = await sql<{ ifcGuid: string }[]>`SELECT ifc_guid FROM bim_elements WHERE model_id = ${dto.modelId} AND ifc_guid IN ${sql(wanted)}`;
      const guids = found.map((f) => f.ifcGuid);
      if (!guids.length) throw new BadRequestException('None of these are building elements of this model.');
      // Replacing a mark closes the old one; an identical mark is left alone, with its verification.
      const closed = await sql`
        UPDATE nexus_element_stages SET removed_at = NOW(), removed_by = ${userId}
        WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND stage = ${dto.stage} AND removed_at IS NULL AND ifc_guid IN ${sql(guids)}
          ${dto.remove ? sql`` : sql`AND (part_pct <> ${part} OR done_on <> ${dto.doneOn} OR (group_key IS NOT NULL AND group_key <> ${dto.groupKey}))`}
        RETURNING id`;
      if (dto.remove) return { marked: 0, removed: closed.length };
      let marked = 0;
      for (const batch of chunks(guids)) {
        const rows = await sql`
          INSERT INTO nexus_element_stages (company_id, project_id, series_id, ifc_guid, stage, group_key, done_on, part_pct, created_by)
          SELECT ${companyId}::uuid, ${projectId}::uuid, ${model.seriesId}::uuid, g, ${dto.stage}::text, ${dto.groupKey}::text, ${dto.doneOn}::date, ${part}::int, ${userId}::uuid
          FROM unnest(${batch}::text[]) AS g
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
