// Projects with many buildings: which building a model belongs to, progress by building, and copying links between models.
import { BadRequestException, Injectable } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import type { NexusBuildingProgress, NexusCopyResult, NexusModel } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { NexusBimService } from './nexus-bim.service';
import { NexusStageService } from './nexus-stage.service';
import { chunks, lockProject } from './nexus-common';
import { earnedFraction } from './qs/stages';
import { plannedFraction, translate, uniformMappings, typeKey } from './engine/buildings';

interface Element { ifcGuid: string; ifcType: string | null; name: string | null; storey: string | null }

@Injectable()
export class NexusBuildingService {
  constructor(private readonly db: DatabaseService, private readonly bim: NexusBimService, private readonly stages: NexusStageService) {}

  /** The building applies to every revision of the model. */
  async setBuilding(companyId: string, projectId: string, modelId: string, buildingId: string | null) {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const models = await this.bim.models(sql, projectId);
      const model = await this.bim.model(sql, projectId, modelId);
      if (buildingId) {
        const [found] = await sql`SELECT 1 FROM buildings WHERE id = ${buildingId} AND project_id = ${projectId}`;
        if (!found) throw new BadRequestException('That building is not part of this project.');
      }
      const ids = models.filter((m) => m.seriesId === model.seriesId).map((m) => m.id);
      await sql`UPDATE bim_models SET building_id = ${buildingId} WHERE project_id = ${projectId} AND id IN ${sql(ids)}`;
      return { buildingId };
    });
  }

  private elements(sql: TransactionSql, modelId: string) {
    return sql<Element[]>`
      SELECT e.ifc_guid, e.ifc_type, e.ifc_name AS name, s.name AS storey
      FROM bim_elements e LEFT JOIN bim_spatial_nodes s ON s.id = e.spatial_node_id WHERE e.model_id = ${modelId}`;
  }

  /** Planned and earned progress of each building's linked elements, the furthest behind first. */
  async progress(companyId: string, projectId: string, today = new Date().toISOString().slice(0, 10)): Promise<NexusBuildingProgress[]> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const current = (await this.bim.models(sql, projectId)).filter((m) => m.isCurrent);
      const buildings = await sql<{ id: string; name: string }[]>`SELECT id, name FROM buildings WHERE project_id = ${projectId} ORDER BY name`;
      const dates = await sql<{ code: string; start: string | null; finish: string | null }[]>`
        SELECT code, to_char(COALESCE(planned_start, early_start), 'YYYY-MM-DD') AS start, to_char(COALESCE(planned_finish, early_finish), 'YYYY-MM-DD') AS finish
        FROM nexus_activities WHERE revision_id = (SELECT id FROM nexus_schedule_revisions WHERE project_id = ${projectId} ORDER BY revision_no DESC LIMIT 1)`;
      const planned = new Map(dates.map((d) => [d.code, plannedFraction(d.start, d.finish, today)]));
      const links = await sql<{ seriesId: string; ifcGuid: string; activityCode: string }[]>`
        SELECT series_id, ifc_guid, activity_code FROM nexus_activity_links WHERE project_id = ${projectId} AND removed_at IS NULL`;
      const marks = await this.stages.marks(sql, projectId);
      const groups = await this.stages.stageGroups(sql, projectId);

      const rows: Array<{ id: string | null; name: string; models: NexusModel[] }> = buildings.map((b) => ({ ...b, models: current.filter((m) => m.buildingId === b.id) }));
      const unassigned = current.filter((m) => !m.buildingId);
      if (unassigned.length) rows.push({ id: null, name: 'Not assigned to a building', models: unassigned });

      const out: NexusBuildingProgress[] = [];
      for (const row of rows) {
        let elements = 0;
        let plannedSum = 0;
        let actualSum = 0;
        for (const model of row.models) {
          const own = links.filter((l) => l.seriesId === model.seriesId);
          if (!own.length) continue;
          const codes = new Map<string, string[]>();
          for (const l of own) (codes.get(l.ifcGuid) ?? codes.set(l.ifcGuid, []).get(l.ifcGuid)!).push(l.activityCode);
          const known = new Map((await this.elements(sql, model.id)).map((e) => [e.ifcGuid, e]));
          for (const [guid, list] of codes) {
            const element = known.get(guid) ?? { ifcType: null, name: null };
            elements += 1;
            plannedSum += list.reduce((n, c) => n + (planned.get(c) ?? 0), 0) / list.length;
            actualSum += earnedFraction(element, marks.filter((m) => m.seriesId === model.seriesId && m.ifcGuid === guid), groups);
          }
        }
        const pct = (n: number) => (elements ? Math.round((n / elements) * 100) : null);
        out.push({ buildingId: row.id, name: row.name, seriesIds: row.models.map((m) => m.seriesId), elements, plannedPct: pct(plannedSum), actualPct: pct(actualSum) });
      }
      const behind = (r: NexusBuildingProgress) => (r.plannedPct === null ? Infinity : r.actualPct! - r.plannedPct);
      return out.sort((a, b) => behind(a) - behind(b));
    });
  }

  /**
   * Links this model's elements the way another model's are linked: same element type (and, for activities, level).
   * `find` and `replace` turn one building's activity IDs and BOQ item numbers into the other's. Marked progress is never copied.
   */
  async copyLinks(companyId: string, projectId: string, userId: string, modelId: string,
    dto: { fromModelId: string; find?: string; replace?: string; preview?: boolean }): Promise<NexusCopyResult> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const target = await this.bim.model(sql, projectId, modelId);
      const source = await this.bim.model(sql, projectId, dto.fromModelId);
      if (source.seriesId === target.seriesId) throw new BadRequestException('Choose a different model to copy from.');
      const from = await this.elements(sql, source.id);
      const to = await this.elements(sql, target.id);
      const rename = (value: string) => translate(value, dto.find, dto.replace);

      const codes = new Set((await sql<{ code: string }[]>`
        SELECT DISTINCT a.code FROM nexus_activities a JOIN nexus_schedule_revisions r ON r.id = a.revision_id WHERE r.project_id = ${projectId}`).map((a) => a.code));
      const items = new Set((await sql<{ itemNo: string }[]>`
        SELECT DISTINCT i.item_no FROM nexus_boq_items i JOIN nexus_boq_revisions r ON r.id = i.boq_revision_id WHERE r.project_id = ${projectId}`).map((i) => i.itemNo));
      const missing = new Set<string>();

      const activityLinks = await sql<{ ifcGuid: string; value: string }[]>`
        SELECT ifc_guid, activity_code AS value FROM nexus_activity_links WHERE project_id = ${projectId} AND series_id = ${source.seriesId} AND removed_at IS NULL`;
      const boqLinks = await sql<{ ifcGuid: string; value: string }[]>`
        SELECT ifc_guid, item_no || E'\\t' || quantity_name AS value FROM nexus_element_links WHERE project_id = ${projectId} AND series_id = ${source.seriesId} AND removed_at IS NULL`;

      const level = (e: Element) => `${typeKey(e)}|${e.storey ?? ''}`;
      const activity = uniformMappings(from, activityLinks, level);
      const boq = uniformMappings(from, boqLinks, typeKey);

      const newActivities: Array<{ ifcGuid: string; code: string }> = [];
      const newItems: Array<{ ifcGuid: string; itemNo: string; quantityName: string }> = [];
      let unmatched = 0;
      for (const e of to) {
        const a = activity.mappings.get(level(e));
        const b = boq.mappings.get(typeKey(e));
        if (!a && !b) unmatched += 1;
        for (const code of a ?? []) {
          const next = rename(code);
          if (codes.has(next)) newActivities.push({ ifcGuid: e.ifcGuid, code: next }); else missing.add(next);
        }
        for (const value of b ?? []) {
          const [itemNo, quantityName] = value.split('\t');
          const next = rename(itemNo);
          if (items.has(next)) newItems.push({ ifcGuid: e.ifcGuid, itemNo: next, quantityName }); else missing.add(next);
        }
      }

      // What is already linked in this model is left as it is.
      const linkedActivities = new Set((await sql<{ key: string }[]>`
        SELECT ifc_guid || E'\\t' || activity_code AS key FROM nexus_activity_links WHERE project_id = ${projectId} AND series_id = ${target.seriesId} AND removed_at IS NULL`).map((r) => r.key));
      const measured = new Set((await sql<{ key: string }[]>`
        SELECT ifc_guid || E'\\t' || quantity_name AS key FROM nexus_element_links WHERE project_id = ${projectId} AND series_id = ${target.seriesId} AND removed_at IS NULL`).map((r) => r.key));
      const freshActivities = newActivities.filter((l) => !linkedActivities.has(`${l.ifcGuid}\t${l.code}`));
      const freshItems = newItems.filter((l) => !measured.has(`${l.ifcGuid}\t${l.quantityName}`));

      if (!dto.preview) {
        for (const part of chunks(freshActivities)) {
          await sql`INSERT INTO nexus_activity_links ${sql(part.map((l) => ({ companyId, projectId, activityCode: l.code, seriesId: target.seriesId, ifcGuid: l.ifcGuid, createdBy: userId })))} ON CONFLICT DO NOTHING`;
        }
        for (const part of chunks(freshItems)) {
          await sql`INSERT INTO nexus_element_links ${sql(part.map((l) => ({ companyId, projectId, itemNo: l.itemNo, seriesId: target.seriesId, ifcGuid: l.ifcGuid, quantityName: l.quantityName, createdBy: userId })))}`;
        }
      }
      return {
        activityLinks: freshActivities.length, boqLinks: freshItems.length, unmatchedElements: unmatched,
        mixedTypes: activity.mixed + boq.mixed, missing: [...missing].sort().slice(0, 20), applied: !dto.preview,
      };
    });
  }
}
