// BIM side of NEXUS. Elements and quantities are read from the tables the IFC service fills; nothing is
// re-parsed or copied. A "series" is one discipline model through its revisions; mappings are stored against
// (series, GlobalId), so they carry over to a new revision wherever the GlobalId still exists.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import type { NexusElement, NexusElementPage, NexusModel, NexusModelDiff } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { chunks, lockProject } from './nexus-common';

export const MAX_LINK_BATCH = 2000;

export interface ElementQuery { search?: string; ifcType?: string; storey?: string; mapped?: 'mapped' | 'unmapped'; page?: number }

@Injectable()
export class NexusBimService {
  constructor(private readonly db: DatabaseService) {}

  /** Ready models with their series; the newest model of each series is the current revision. */
  async models(sql: TransactionSql, projectId: string): Promise<NexusModel[]> {
    const rows = await sql`
      SELECT m.id, m.name, m.version, m.created_at, (m.fragments_storage_key IS NOT NULL) AS fragments_ready,
             COALESCE(s.series_id, m.root_model_id, m.id) AS series_id,
             COALESCE(m.element_count, 0) AS element_count, m.building_id, d.discipline
      FROM bim_models m LEFT JOIN nexus_model_series s ON s.model_id = m.id
      LEFT JOIN nexus_model_disciplines d ON d.project_id = m.project_id AND d.series_id = COALESCE(s.series_id, m.root_model_id, m.id)
      WHERE m.project_id = ${projectId} AND m.status = 'ready'
      ORDER BY m.created_at DESC`;
    const models = rows as unknown as Omit<NexusModel, 'isCurrent'>[];
    // A new revision keeps the building of the model it replaces.
    const building = new Map<string, string>();
    for (const m of models) if (m.buildingId && !building.has(m.seriesId)) building.set(m.seriesId, m.buildingId);
    const seen = new Set<string>();
    return models.map((m) => {
      const isCurrent = !seen.has(m.seriesId);
      seen.add(m.seriesId);
      return { ...m, buildingId: building.get(m.seriesId) ?? null, isCurrent };
    });
  }

  listModels(companyId: string, projectId: string): Promise<NexusModel[]> {
    return this.db.withTenant(companyId, (sql) => this.models(sql, projectId));
  }

  async model(sql: TransactionSql, projectId: string, modelId: string): Promise<NexusModel> {
    const found = (await this.models(sql, projectId)).find((m) => m.id === modelId);
    if (!found) throw new NotFoundException('Model not found, or it has not finished processing.');
    return found;
  }

  /** Declares a model to be a new revision of an earlier one. */
  async setSeries(companyId: string, projectId: string, userId: string, modelId: string, previousModelId: string) {
    if (modelId === previousModelId) throw new BadRequestException('Choose a different, earlier model.');
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const model = await this.model(sql, projectId, modelId);
      const previous = await this.model(sql, projectId, previousModelId);
      const [{ n }] = await sql`
        SELECT COUNT(*)::int AS n FROM (
          SELECT series_id FROM nexus_element_links WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND removed_at IS NULL
          UNION ALL SELECT series_id FROM nexus_activity_links WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND removed_at IS NULL
        ) x`;
      if (n > 0 && model.seriesId !== previous.seriesId) {
        throw new BadRequestException('This model already has mappings of its own. Remove them before making it a revision of another model.');
      }
      await sql`
        INSERT INTO nexus_model_series (model_id, company_id, project_id, series_id, set_by)
        VALUES (${modelId}, ${companyId}, ${projectId}, ${previous.seriesId}, ${userId})
        ON CONFLICT (model_id) DO UPDATE SET series_id = EXCLUDED.series_id, set_by = EXCLUDED.set_by, set_at = NOW()`;
      return { seriesId: previous.seriesId };
    });
  }

  async elements(companyId: string, projectId: string, modelId: string, q: ElementQuery, perPage = 100): Promise<NexusElementPage> {
    return this.db.withTenant(companyId, async (sql) => {
      const model = await this.model(sql, projectId, modelId);
      const search = q.search?.trim() ? `%${q.search.trim().replace(/[\\%_]/g, '\\$&')}%` : null;
      const linked = sql`(
        EXISTS (SELECT 1 FROM nexus_element_links l WHERE l.project_id = ${projectId} AND l.series_id = ${model.seriesId} AND l.ifc_guid = e.ifc_guid AND l.removed_at IS NULL))`;
      const where = sql`
        e.model_id = ${modelId}
        ${search ? sql`AND (e.ifc_name ILIKE ${search} OR e.ifc_guid ILIKE ${search} OR e.ifc_type ILIKE ${search})` : sql``}
        ${q.ifcType ? sql`AND e.ifc_type = ${q.ifcType}` : sql``}
        ${q.storey ? sql`AND s.name = ${q.storey}` : sql``}
        ${q.mapped === 'mapped' ? sql`AND ${linked}` : q.mapped === 'unmapped' ? sql`AND NOT ${linked}` : sql``}`;
      const [{ total }] = await sql`
        SELECT COUNT(*)::int AS total FROM bim_elements e LEFT JOIN bim_spatial_nodes s ON s.id = e.spatial_node_id WHERE ${where}`;
      const offset = (Math.max(1, q.page ?? 1) - 1) * perPage;
      const rows = await sql<Array<{ ifcGuid: string; ifcType: string; name: string | null; storey: string | null; id: string }>>`
        SELECT e.id, e.ifc_guid, e.ifc_type, e.ifc_name AS name, s.name AS storey
        FROM bim_elements e LEFT JOIN bim_spatial_nodes s ON s.id = e.spatial_node_id
        WHERE ${where} ORDER BY e.ifc_type, e.ifc_name, e.ifc_guid LIMIT ${perPage} OFFSET ${offset}`;
      const elements = await this.describe(sql, projectId, model.seriesId, rows);
      const types = await sql<{ ifcType: string }[]>`SELECT DISTINCT ifc_type FROM bim_elements WHERE model_id = ${modelId} ORDER BY ifc_type`;
      const storeys = await sql<{ name: string }[]>`
        SELECT DISTINCT s.name FROM bim_elements e JOIN bim_spatial_nodes s ON s.id = e.spatial_node_id WHERE e.model_id = ${modelId} AND s.name IS NOT NULL ORDER BY s.name`;
      return { elements, total, ifcTypes: types.map((t) => t.ifcType), storeys: storeys.map((s) => s.name) };
    });
  }

  /** Adds quantities, materials and mappings to a set of element rows. */
  async describe(sql: TransactionSql, projectId: string, seriesId: string, rows: Array<{ id: string; ifcGuid: string; ifcType: string; name: string | null; storey: string | null }>): Promise<NexusElement[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const guids = rows.map((r) => r.ifcGuid);
    const quantities = await sql<{ elementId: string; quantitySet: string | null; name: string; value: string | null; unit: string | null }[]>`
      SELECT element_id, quantity_set, name, value, unit FROM bim_element_quantities WHERE element_id IN ${sql(ids)} ORDER BY quantity_set, name`;
    const materials = await sql<{ elementId: string; name: string }[]>`
      SELECT em.element_id, m.name FROM bim_element_materials em JOIN bim_materials m ON m.id = em.material_id WHERE em.element_id IN ${sql(ids)} ORDER BY m.name`;
    const boq = await sql<{ id: string; ifcGuid: string; itemNo: string; quantityName: string }[]>`
      SELECT id, ifc_guid, item_no, quantity_name FROM nexus_element_links
      WHERE project_id = ${projectId} AND series_id = ${seriesId} AND removed_at IS NULL AND ifc_guid IN ${sql(guids)}`;
    const acts = await sql<{ id: string; ifcGuid: string; activityCode: string }[]>`
      SELECT id, ifc_guid, activity_code FROM nexus_activity_links
      WHERE project_id = ${projectId} AND series_id = ${seriesId} AND removed_at IS NULL AND ifc_guid IN ${sql(guids)}`;
    return rows.map((r) => ({
      ifcGuid: r.ifcGuid, ifcType: r.ifcType, name: r.name, storey: r.storey,
      materials: materials.filter((m) => m.elementId === r.id).map((m) => m.name),
      quantities: quantities.filter((x) => x.elementId === r.id).map((x) => ({ set: x.quantitySet, name: x.name, value: x.value === null ? null : Number(x.value), unit: x.unit })),
      boqLinks: boq.filter((l) => l.ifcGuid === r.ifcGuid).map((l) => ({ linkId: l.id, itemNo: l.itemNo, quantityName: l.quantityName })),
      activityLinks: acts.filter((l) => l.ifcGuid === r.ifcGuid).map((l) => ({ linkId: l.id, activityCode: l.activityCode })),
    }));
  }

  async element(companyId: string, projectId: string, modelId: string, guid: string): Promise<NexusElement> {
    return this.db.withTenant(companyId, async (sql) => {
      const model = await this.model(sql, projectId, modelId);
      const rows = await sql<Array<{ ifcGuid: string; ifcType: string; name: string | null; storey: string | null; id: string }>>`
        SELECT e.id, e.ifc_guid, e.ifc_type, e.ifc_name AS name, s.name AS storey
        FROM bim_elements e LEFT JOIN bim_spatial_nodes s ON s.id = e.spatial_node_id WHERE e.model_id = ${modelId} AND e.ifc_guid = ${guid}`;
      if (!rows.length) throw new NotFoundException('Element not found in this model.');
      return (await this.describe(sql, projectId, model.seriesId, rows))[0];
    });
  }

  /** New, removed and modified elements (type, name or quantities) between two models, by GlobalId. */
  async compareModels(companyId: string, projectId: string, fromId: string, toId: string): Promise<NexusModelDiff> {
    return this.db.withTenant(companyId, async (sql) => {
      await this.model(sql, projectId, fromId);
      await this.model(sql, projectId, toId);
      const load = async (modelId: string) => {
        const rows = await sql<{ ifcGuid: string; signature: string }[]>`
          SELECT e.ifc_guid, e.ifc_type || '|' || COALESCE(e.ifc_name, '') || '|' || COALESCE(
            (SELECT string_agg(q.name || '=' || ROUND(q.value, 3)::text, ';' ORDER BY q.quantity_set, q.name, q.value) FROM bim_element_quantities q WHERE q.element_id = e.id), '') AS signature
          FROM bim_elements e WHERE e.model_id = ${modelId}`;
        return new Map(rows.map((r) => [r.ifcGuid, r.signature]));
      };
      const from = await load(fromId);
      const to = await load(toId);
      const diff: NexusModelDiff = { added: [], removed: [], modified: [], unchanged: 0 };
      for (const [guid, sig] of to) {
        if (!from.has(guid)) diff.added.push(guid);
        else if (from.get(guid) !== sig) diff.modified.push(guid);
        else diff.unchanged++;
      }
      diff.removed = [...from.keys()].filter((g) => !to.has(g));
      return diff;
    });
  }

  private async assertGuids(sql: TransactionSql, modelId: string, guids: string[]): Promise<void> {
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM bim_elements WHERE model_id = ${modelId} AND ifc_guid IN ${sql(guids)}`;
    if (n !== guids.length) throw new BadRequestException('Some of the elements are not in this model.');
  }

  /** Every GlobalId matching a filter, for "map all filtered". */
  async matchingGuids(companyId: string, projectId: string, modelId: string, q: ElementQuery): Promise<{ guids: string[] }> {
    const page = await this.elements(companyId, projectId, modelId, { ...q, page: 1 }, MAX_LINK_BATCH + 1);
    if (page.total > MAX_LINK_BATCH) throw new BadRequestException(`More than ${MAX_LINK_BATCH} elements match. Narrow the filter.`);
    return { guids: page.elements.map((e) => e.ifcGuid) };
  }

  async linkBoq(companyId: string, projectId: string, userId: string, dto: { modelId: string; guids: string[]; itemNo: string; quantityName: string }) {
    const guids = [...new Set(dto.guids)];
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const model = await this.model(sql, projectId, dto.modelId);
      await this.assertGuids(sql, dto.modelId, guids);
      const [item] = await sql`
        SELECT 1 FROM nexus_boq_items i JOIN nexus_boq_revisions r ON r.id = i.boq_revision_id
        WHERE r.project_id = ${projectId} AND i.item_no = ${dto.itemNo} LIMIT 1`;
      if (!item) throw new BadRequestException(`BOQ item "${dto.itemNo}" does not exist in this project.`);
      // One property per item: adding lengths to areas would give a meaningless total.
      const [other] = await sql<{ quantityName: string }[]>`
        SELECT quantity_name FROM (
          SELECT quantity_name, 0 AS rank FROM nexus_measurement_rules WHERE project_id = ${projectId} AND item_no = ${dto.itemNo}
          UNION ALL SELECT quantity_name, 1 FROM nexus_element_links WHERE project_id = ${projectId} AND item_no = ${dto.itemNo} AND removed_at IS NULL
        ) x ORDER BY rank LIMIT 1`;
      if (other && other.quantityName !== dto.quantityName) {
        throw new BadRequestException(`BOQ item "${dto.itemNo}" measures "${other.quantityName}". Use that property, or change it in the item's measurement rule.`);
      }
      // Scope already measured by another item is refused, never moved silently.
      const taken = await sql<{ ifcGuid: string; itemNo: string }[]>`
        SELECT ifc_guid, item_no FROM nexus_element_links
        WHERE project_id = ${projectId} AND series_id = ${model.seriesId} AND quantity_name = ${dto.quantityName} AND removed_at IS NULL AND ifc_guid IN ${sql(guids)}`;
      const busy = new Set(taken.map((t) => t.ifcGuid));
      const fresh = guids.filter((g) => !busy.has(g)).map((ifcGuid) => ({
        companyId, projectId, itemNo: dto.itemNo, seriesId: model.seriesId, ifcGuid, quantityName: dto.quantityName, createdBy: userId,
      }));
      for (const part of chunks(fresh)) await sql`INSERT INTO nexus_element_links ${sql(part)}`;
      return { linked: fresh.length, alreadyMeasured: taken.filter((t) => t.itemNo !== dto.itemNo).map((t) => ({ ifcGuid: t.ifcGuid, itemNo: t.itemNo })) };
    });
  }

  async linkActivity(companyId: string, projectId: string, userId: string, dto: { modelId: string; guids: string[]; activityCode: string }) {
    const guids = [...new Set(dto.guids)];
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const model = await this.model(sql, projectId, dto.modelId);
      await this.assertGuids(sql, dto.modelId, guids);
      const [known] = await sql`
        SELECT 1 FROM nexus_activities a JOIN nexus_schedule_revisions r ON r.id = a.revision_id
        WHERE r.project_id = ${projectId} AND a.code = ${dto.activityCode} LIMIT 1`;
      if (!known) throw new BadRequestException(`No activity "${dto.activityCode}" in this project's schedules.`);
      let linked = 0;
      for (const ifcGuid of guids) {
        const rows = await sql`
          INSERT INTO nexus_activity_links (company_id, project_id, activity_code, series_id, ifc_guid, created_by)
          VALUES (${companyId}, ${projectId}, ${dto.activityCode}, ${model.seriesId}, ${ifcGuid}, ${userId})
          ON CONFLICT DO NOTHING RETURNING id`;
        linked += rows.length;
      }
      return { linked };
    });
  }

  /** Mappings are closed, not deleted, so their history is kept. */
  async unlink(companyId: string, projectId: string, userId: string, kind: 'boq' | 'activity', linkId: string) {
    const rows = await this.db.withTenant(companyId, (sql) => kind === 'boq'
      ? sql`UPDATE nexus_element_links SET removed_at = NOW(), removed_by = ${userId} WHERE id = ${linkId} AND project_id = ${projectId} AND removed_at IS NULL RETURNING id`
      : sql`UPDATE nexus_activity_links SET removed_at = NOW(), removed_by = ${userId} WHERE id = ${linkId} AND project_id = ${projectId} AND removed_at IS NULL RETURNING id`);
    if (!rows.length) throw new NotFoundException('Mapping not found.');
    return { removed: true };
  }
}
