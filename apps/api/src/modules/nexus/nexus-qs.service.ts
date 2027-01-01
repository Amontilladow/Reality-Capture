// BOQ, QS adjustments, executed quantities and the cost summary.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import ExcelJS from 'exceljs';
import type { NexusAdjustment, NexusBoqRevision, NexusCostLine, NexusCostSummary, NexusExecuted } from '@engineeringos/types';
import { asJson, DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { NexusFilesService } from './nexus-files.service';
import { NexusBimService } from './nexus-bim.service';
import { assertSecondPerson, chunks, lockProject } from './nexus-common';
import { NexusStageService } from './nexus-stage.service';
import { credits, type Mark } from './qs/stages';
import { BoqParseError, parseBoqWorkbook } from './boq/boq-xlsx';
import { costLine, elementKey, itemQuantity, measureElements, roundMoney, roundQty, unitWarning, type Adjustment, type MappedElement, type MeasuredElement } from './qs/measure';

type Caller = { id: string; companyId: string; companyRole: string };

interface ItemRow { itemNo: string; description: string; unit: string; section: string | null; trade: string | null; quantity: string; rate: string; amount: string }
interface RuleRow { itemNo: string; quantityName: string; factor: string; deduction: string; addition: string; note: string | null; stage: string | null }

interface Measurement {
  boq: NexusBoqRevision | null;
  items: ItemRow[];
  rules: Map<string, RuleRow>;
  elements: Map<string, Array<MeasuredElement & { modelName: string; ifcType: string | null; elementName: string | null; storey: string | null }>>;
  adjustments: Array<Adjustment & { itemNo: string }>;
}

@Injectable()
export class NexusQsService {
  constructor(private readonly db: DatabaseService, private readonly files: NexusFilesService, private readonly bim: NexusBimService, private readonly stages: NexusStageService) {}

  async importBoq(companyId: string, projectId: string, userId: string, dto: { storageKey: string; fileName: string; currency?: string }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    if (!/\.xlsx$/i.test(dto.fileName)) throw new BadRequestException('The BOQ must be an .xlsx file.');
    const buffer = await this.files.read(companyId, projectId, dto.storageKey);
    const parsed = await parseBoqWorkbook(buffer).catch((error: unknown) => {
      if (error instanceof BoqParseError) throw new BadRequestException(error.message);
      throw error;
    });
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const [{ next }] = await sql`SELECT COALESCE(MAX(revision_no), 0) + 1 AS next FROM nexus_boq_revisions WHERE project_id = ${projectId}`;
      const [revision] = await sql`
        INSERT INTO nexus_boq_revisions (company_id, project_id, revision_no, file_name, storage_key, currency, warnings, imported_by)
        VALUES (${companyId}, ${projectId}, ${next}, ${dto.fileName}, ${dto.storageKey}, ${(dto.currency ?? 'AED').toUpperCase()}, ${sql.json(asJson(parsed.warnings))}, ${userId})
        RETURNING id`;
      const rows = parsed.rows.map((r) => ({ companyId, boqRevisionId: revision.id as string, ...r }));
      for (const part of chunks(rows)) await sql`INSERT INTO nexus_boq_items ${sql(part)}`;
      return { id: revision.id as string, revisionNo: next as number, items: rows.length, warnings: parsed.warnings };
    });
  }

  private async boqRevisions(sql: TransactionSql, projectId: string): Promise<NexusBoqRevision[]> {
    const rows = await sql`
      SELECT r.id, r.revision_no, r.file_name, r.currency, r.status, r.warnings, r.created_at,
             COUNT(i.id)::int AS item_count, COALESCE(SUM(i.amount), 0) AS total
      FROM nexus_boq_revisions r LEFT JOIN nexus_boq_items i ON i.boq_revision_id = r.id
      WHERE r.project_id = ${projectId} GROUP BY r.id ORDER BY r.revision_no DESC`;
    return (rows as unknown as NexusBoqRevision[]).map((r) => ({ ...r, total: Number(r.total) }));
  }

  listBoqRevisions(companyId: string, projectId: string) {
    return this.db.withTenant(companyId, (sql) => this.boqRevisions(sql, projectId));
  }

  async approveBoq(companyId: string, projectId: string, revisionId: string, userId: string) {
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      UPDATE nexus_boq_revisions SET status = 'approved', approved_by = ${userId}, approved_at = NOW()
      WHERE id = ${revisionId} AND project_id = ${projectId} AND status = 'draft' RETURNING id`);
    if (!rows.length) throw new BadRequestException('This BOQ revision does not exist or is already approved.');
    return { approved: true };
  }

  /** The contract BOQ: the latest approved revision, or the latest draft while none is approved. */
  private currentBoq(revisions: NexusBoqRevision[]): NexusBoqRevision | null {
    return revisions.find((r) => r.status === 'approved') ?? revisions[0] ?? null;
  }

  /** Mapped elements of every item, measured in the current revision of each model series. */
  private async measure(sql: TransactionSql, projectId: string): Promise<Measurement> {
    const boq = this.currentBoq(await this.boqRevisions(sql, projectId));
    const out: Measurement = { boq, items: [], rules: new Map(), elements: new Map(), adjustments: [] };
    if (!boq) return out;
    out.items = (await sql`
      SELECT item_no, description, unit, section, trade, quantity, rate, amount FROM nexus_boq_items WHERE boq_revision_id = ${boq.id} ORDER BY row_no, item_no`) as unknown as ItemRow[];
    const rules = (await sql`SELECT item_no, quantity_name, factor, deduction, addition, note, stage FROM nexus_measurement_rules WHERE project_id = ${projectId}`) as unknown as RuleRow[];
    out.rules = new Map(rules.map((r) => [r.itemNo, r]));
    const adjustments = await sql<Array<{ itemNo: string; seriesId: string; ifcGuid: string; quantityName: string; originalQty: string; adjustedQty: string; status: Adjustment['status'] }>>`
      SELECT item_no, series_id, ifc_guid, quantity_name, original_qty, adjusted_qty, status FROM nexus_qs_adjustments WHERE project_id = ${projectId} ORDER BY created_at DESC`;
    out.adjustments = adjustments.map((a) => ({ ...a, originalQty: Number(a.originalQty), adjustedQty: Number(a.adjustedQty) }));

    const current = (await this.bim.models(sql, projectId)).filter((m) => m.isCurrent);
    const modelBySeries = new Map(current.map((m) => [m.seriesId, m]));
    const links = await sql<{ itemNo: string; seriesId: string; ifcGuid: string; quantityName: string }[]>`
      SELECT item_no, series_id, ifc_guid, quantity_name FROM nexus_element_links WHERE project_id = ${projectId} AND removed_at IS NULL`;

    const found = new Map<string, { value: number | null; unit: string | null; ifcType: string; elementName: string | null; storey: string | null }>();
    for (const [seriesId, model] of modelBySeries) {
      const wanted = links.filter((l) => l.seriesId === seriesId);
      if (!wanted.length) continue;
      const guids = [...new Set(wanted.map((l) => l.ifcGuid))];
      const names = [...new Set(wanted.map((l) => l.quantityName))];
      for (const part of chunks(guids, 5000)) {
        const rows = await sql<{ ifcGuid: string; ifcType: string; elementName: string | null; storey: string | null; name: string | null; value: string | null; unit: string | null }[]>`
          SELECT e.ifc_guid, e.ifc_type, e.ifc_name AS element_name, s.name AS storey, q.name, q.value, q.unit
          FROM bim_elements e
          LEFT JOIN bim_spatial_nodes s ON s.id = e.spatial_node_id
          LEFT JOIN bim_element_quantities q ON q.element_id = e.id AND q.name IN ${sql(names)}
          WHERE e.model_id = ${model.id} AND e.ifc_guid IN ${sql(part)}
          ORDER BY q.quantity_set`;
        for (const r of rows) {
          const base = { ifcType: r.ifcType, elementName: r.elementName, storey: r.storey };
          const key = (name: string) => elementKey({ seriesId, ifcGuid: r.ifcGuid, quantityName: name });
          if (!found.has(key(''))) found.set(key(''), { value: null, unit: null, ...base });
          // The first quantity set wins when two sets carry the same name.
          if (r.name && !found.has(key(r.name))) found.set(key(r.name), { value: r.value === null ? null : Number(r.value), unit: r.unit, ...base });
        }
      }
    }

    const byItem = new Map<string, Array<MappedElement & { modelName: string; ifcType: string | null; elementName: string | null; storey: string | null }>>();
    for (const l of links) {
      const presence = found.get(elementKey({ ...l, quantityName: '' }));
      const quantity = found.get(elementKey(l));
      const element = {
        seriesId: l.seriesId, ifcGuid: l.ifcGuid, quantityName: l.quantityName,
        present: !!presence,
        // "Count" measures the element itself.
        value: l.quantityName === 'Count' ? (presence ? 1 : null) : quantity?.value ?? null,
        unit: l.quantityName === 'Count' ? 'nr' : quantity?.unit ?? null,
        modelName: modelBySeries.get(l.seriesId)?.name ?? '', ifcType: presence?.ifcType ?? null, elementName: presence?.elementName ?? null, storey: presence?.storey ?? null,
      };
      (byItem.get(l.itemNo) ?? byItem.set(l.itemNo, []).get(l.itemNo)!).push(element);
    }
    for (const [itemNo, elements] of byItem) {
      out.elements.set(itemNo, measureElements(elements, out.adjustments.filter((a) => a.itemNo === itemNo)) as Measurement['elements'] extends Map<string, infer V> ? V : never);
    }
    return out;
  }

  async costSummary(companyId: string, projectId: string): Promise<NexusCostSummary> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const m = await this.measure(sql, projectId);
      const executed = await sql<{ itemNo: string; month: string; quantity: string }[]>`
        SELECT item_no, to_char(period, 'YYYY-MM') AS month, SUM(quantity) AS quantity FROM nexus_executed_quantities
        WHERE project_id = ${projectId} AND status = 'verified' GROUP BY item_no, to_char(period, 'YYYY-MM') ORDER BY 2`;

      // Verified stage marks on mapped elements earn their share of the measured quantity.
      const stageLists = await this.stages.stageGroups(sql, projectId);
      const marks = new Map<string, Mark[]>();
      for (const mark of await this.stages.marks(sql, projectId)) {
        if (!mark.verified) continue;
        const key = `${mark.seriesId}|${mark.ifcGuid}`;
        (marks.get(key) ?? marks.set(key, []).get(key)!).push(mark);
      }
      const earned = new Map(m.items.map((i) => {
        const rule = m.rules.get(i.itemNo);
        const list = m.elements.get(i.itemNo) ?? [];
        // Scaled so that everything done equals the model quantity, deductions and additions included.
        const gross = list.reduce((n, e) => n + e.measured, 0);
        const total = itemQuantity(list, { factor: Number(rule?.factor ?? 1), deduction: Number(rule?.deduction ?? 0), addition: Number(rule?.addition ?? 0) }) ?? 0;
        const perUnit = gross > 0 ? Math.max(0, total) / gross : 0;
        return [i.itemNo, list.flatMap((e) =>
          credits({ ifcType: e.ifcType, name: e.elementName }, marks.get(`${e.seriesId}|${e.ifcGuid}`) ?? [], stageLists, rule?.stage)
            .map((c) => ({ seriesId: e.seriesId, month: c.doneOn.slice(0, 7), quantity: e.measured * c.fraction * perUnit })))];
      }));

      const buildingOf = new Map((await this.bim.models(sql, projectId)).map((x) => [x.seriesId, x.buildingId]));
      // The same item in several buildings is normal; two models of one building may draw the same work twice.
      const twice = (seriesIds: string[]) => {
        const buildings = [...new Set(seriesIds)].map((s) => buildingOf.get(s) ?? '');
        return new Set(buildings).size < buildings.length;
      };

      const lines: NexusCostLine[] = m.items.map((i) => {
        const rule = m.rules.get(i.itemNo);
        const elements = m.elements.get(i.itemNo) ?? [];
        const parsed = { factor: Number(rule?.factor ?? 1), deduction: Number(rule?.deduction ?? 0), addition: Number(rule?.addition ?? 0) };
        const stageQty = roundQty(earned.get(i.itemNo)!.reduce((n, e) => n + e.quantity, 0));
        const executedQty = executed.filter((e) => e.itemNo === i.itemNo).reduce((n, e) => n + Number(e.quantity), stageQty);
        return {
          itemNo: i.itemNo, description: i.description, unit: i.unit, section: i.section, trade: i.trade,
          ...costLine({ quantity: Number(i.quantity), rate: Number(i.rate), amount: Number(i.amount) }, itemQuantity(elements, parsed), executedQty),
          elementCount: elements.length,
          exceptions: elements.filter((e) => e.state === 'removed' || e.state === 'no_quantity' || e.state === 'superseded').length,
          pendingAdjustments: elements.filter((e) => e.state === 'under_review').length,
          unitWarning: unitWarning(i.unit, elements.filter((e) => e.present && e.value !== null && e.quantityName !== 'Count').map((e) => e.unit), parsed.factor),
          rule: rule ? { quantityName: rule.quantityName, ...parsed, note: rule.note, stage: rule.stage } : null,
          stageQty,
          modelsWarning: twice(elements.map((e) => e.seriesId)) ? 'Measured from two models of the same building: check nothing is drawn twice.' : null,
        };
      });

      const sum = (list: NexusCostLine[], f: (l: NexusCostLine) => number | null) => roundMoney(list.reduce((n, l) => n + (f(l) ?? 0), 0));
      const trades = [...new Set(lines.map((l) => l.trade ?? l.section ?? 'Unclassified'))].map((trade) => {
        const own = lines.filter((l) => (l.trade ?? l.section ?? 'Unclassified') === trade);
        return { trade, contractValue: sum(own, (l) => l.contractValue), modelValue: sum(own, (l) => l.modelValue), executedValue: sum(own, (l) => l.executedValue) };
      });
      const rates = new Map(lines.map((l) => [l.itemNo, l.rate]));
      const byMonth = new Map<string, number>();
      const fromMarks = [...earned].flatMap(([itemNo, list]) => list.map((e) => ({ itemNo, ...e })));
      for (const e of [...executed, ...fromMarks]) if (rates.has(e.itemNo)) byMonth.set(e.month, (byMonth.get(e.month) ?? 0) + Number(e.quantity) * rates.get(e.itemNo)!);
      // Value earned by verified marks, per model, for the summary by building.
      const stageValueBySeries: Record<string, number> = {};
      for (const e of fromMarks) stageValueBySeries[e.seriesId] = roundMoney((stageValueBySeries[e.seriesId] ?? 0) + e.quantity * (rates.get(e.itemNo) ?? 0));
      let cumulative = 0;
      return {
        stageValueBySeries,
        boq: m.boq,
        lines,
        totals: {
          contractValue: sum(lines, (l) => l.contractValue), modelValue: sum(lines, (l) => l.modelValue), executedValue: sum(lines, (l) => l.executedValue),
          // Variance only over the items the model measures; unmapped items are not a saving.
          costVariance: sum(lines, (l) => l.costVariance), remainingValue: sum(lines, (l) => l.remainingValue),
        },
        trades,
        monthly: [...byMonth.entries()].sort().map(([month, value]) => ({ month, value: roundMoney(value), cumulative: (cumulative = roundMoney(cumulative + value)) })),
      };
    });
  }

  /** Element-level register of everything mapped, with the raw and measured quantity, as Excel. */
  async exportMeasurement(companyId: string, projectId: string): Promise<Buffer> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const m = await this.db.withTenant(companyId, (sql) => this.measure(sql, projectId));
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Measurement');
    sheet.columns = [
      ['BOQ item', 14], ['Description', 40], ['Unit', 8], ['Model', 24], ['IFC type', 20], ['Storey', 16], ['GlobalId', 26],
      ['Quantity property', 18], ['Model quantity', 16], ['Model unit', 10], ['Measured quantity', 18], ['Status', 14],
    ].map(([header, width]) => ({ header: header as string, width: width as number }));
    sheet.getRow(1).font = { bold: true };
    // Text from imported files is written as a string, never as a formula.
    for (const item of m.items) {
      for (const e of m.elements.get(item.itemNo) ?? []) {
        sheet.addRow([item.itemNo, item.description, item.unit, e.modelName, e.ifcType, e.storey, e.ifcGuid, e.quantityName, e.value, e.unit, e.measured, e.state]);
      }
    }
    return Buffer.from(await book.xlsx.writeBuffer());
  }

  async itemElements(companyId: string, projectId: string, itemNo: string) {
    return this.db.withTenant(companyId, async (sql) => {
      const m = await this.measure(sql, projectId);
      const links = await sql<{ id: string; seriesId: string; ifcGuid: string; quantityName: string }[]>`
        SELECT id, series_id, ifc_guid, quantity_name FROM nexus_element_links WHERE project_id = ${projectId} AND item_no = ${itemNo} AND removed_at IS NULL`;
      const ids = new Map(links.map((l) => [elementKey(l), l.id]));
      return (m.elements.get(itemNo) ?? []).map((e) => ({ ...e, linkId: ids.get(elementKey(e))! }));
    });
  }

  async setRule(companyId: string, projectId: string, userId: string, dto: { itemNo: string; quantityName: string; factor?: number; deduction?: number; addition?: number; note?: string; stage?: string }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const [{ n }] = await sql`
        SELECT COUNT(*)::int AS n FROM nexus_element_links mine
        JOIN nexus_element_links other ON other.project_id = mine.project_id AND other.series_id = mine.series_id AND other.ifc_guid = mine.ifc_guid
          AND other.quantity_name = ${dto.quantityName} AND other.item_no <> mine.item_no AND other.removed_at IS NULL
        WHERE mine.project_id = ${projectId} AND mine.item_no = ${dto.itemNo} AND mine.removed_at IS NULL`;
      if (n > 0) throw new BadRequestException(`${n} element(s) already have "${dto.quantityName}" measured by another BOQ item. Remove those mappings first.`);
      await sql`
        INSERT INTO nexus_measurement_rules (company_id, project_id, item_no, quantity_name, factor, deduction, addition, note, stage, updated_by)
        VALUES (${companyId}, ${projectId}, ${dto.itemNo}, ${dto.quantityName}, ${dto.factor ?? 1}, ${dto.deduction ?? 0}, ${dto.addition ?? 0}, ${dto.note ?? null}, ${dto.stage ?? null}, ${userId})
        ON CONFLICT (project_id, item_no) DO UPDATE SET quantity_name = EXCLUDED.quantity_name, factor = EXCLUDED.factor,
          deduction = EXCLUDED.deduction, addition = EXCLUDED.addition, note = EXCLUDED.note, stage = EXCLUDED.stage, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
      // Mappings on another property are closed and reopened on the chosen one, so the history shows the change.
      const moved = await sql`
        WITH closed AS (
          UPDATE nexus_element_links SET removed_at = NOW(), removed_by = ${userId}
          WHERE project_id = ${projectId} AND item_no = ${dto.itemNo} AND quantity_name <> ${dto.quantityName} AND removed_at IS NULL
          RETURNING series_id, ifc_guid
        )
        INSERT INTO nexus_element_links (company_id, project_id, item_no, series_id, ifc_guid, quantity_name, created_by)
        SELECT DISTINCT ${companyId}::uuid, ${projectId}::uuid, ${dto.itemNo}::text, c.series_id, c.ifc_guid, ${dto.quantityName}::text, ${userId}::uuid
        FROM closed c
        WHERE NOT EXISTS (SELECT 1 FROM nexus_element_links l WHERE l.project_id = ${projectId} AND l.series_id = c.series_id
          AND l.ifc_guid = c.ifc_guid AND l.quantity_name = ${dto.quantityName} AND l.removed_at IS NULL)
        RETURNING id`;
      return { saved: true, remapped: moved.length };
    });
  }

  async addAdjustment(companyId: string, projectId: string, userId: string, dto: { itemNo: string; linkId: string; adjustedQty: number; reason: string }) {
    return this.db.withTenant(companyId, async (sql) => {
      await lockProject(sql, projectId);
      const m = await this.measure(sql, projectId);
      const [link] = await sql<{ seriesId: string; ifcGuid: string; quantityName: string }[]>`
        SELECT series_id, ifc_guid, quantity_name FROM nexus_element_links WHERE id = ${dto.linkId} AND project_id = ${projectId} AND item_no = ${dto.itemNo} AND removed_at IS NULL`;
      if (!link || !m.boq) throw new NotFoundException('This element is not mapped to the BOQ item.');
      const element = (m.elements.get(dto.itemNo) ?? []).find((e) => elementKey(e) === elementKey(link));
      if (!element || element.value === null) throw new BadRequestException('The element has no model quantity to adjust.');
      const model = (await this.bim.models(sql, projectId)).find((x) => x.isCurrent && x.seriesId === link.seriesId)!;
      const [row] = await sql`
        INSERT INTO nexus_qs_adjustments (company_id, project_id, item_no, series_id, ifc_guid, quantity_name, model_id, boq_revision_id, original_qty, adjusted_qty, reason, created_by)
        VALUES (${companyId}, ${projectId}, ${dto.itemNo}, ${link.seriesId}, ${link.ifcGuid}, ${link.quantityName}, ${model.id}, ${m.boq.id}, ${element.value}, ${dto.adjustedQty}, ${dto.reason}, ${userId})
        RETURNING id`;
      return { id: row.id as string };
    });
  }

  listAdjustments(companyId: string, projectId: string): Promise<NexusAdjustment[]> {
    return this.db.withTenant(companyId, async (sql) => {
      const rows = await sql`
        SELECT a.id, a.item_no, a.ifc_guid, a.quantity_name, a.original_qty, a.adjusted_qty, a.reason, a.status, a.created_at, a.reviewed_at,
               c.first_name || ' ' || c.last_name AS created_by_name, v.first_name || ' ' || v.last_name AS reviewed_by_name
        FROM nexus_qs_adjustments a LEFT JOIN users c ON c.id = a.created_by LEFT JOIN users v ON v.id = a.reviewed_by
        WHERE a.project_id = ${projectId} ORDER BY a.created_at DESC LIMIT 500`;
      return (rows as unknown as NexusAdjustment[]).map((r) => ({ ...r, originalQty: Number(r.originalQty), adjustedQty: Number(r.adjustedQty) }));
    });
  }

  async addExecuted(companyId: string, projectId: string, userId: string, dto: { itemNo: string; period: string; quantity: number; note?: string }) {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const [item] = await sql`
        SELECT 1 FROM nexus_boq_items i JOIN nexus_boq_revisions r ON r.id = i.boq_revision_id WHERE r.project_id = ${projectId} AND i.item_no = ${dto.itemNo} LIMIT 1`;
      if (!item) throw new BadRequestException(`BOQ item "${dto.itemNo}" does not exist in this project.`);
      const [row] = await sql`
        INSERT INTO nexus_executed_quantities (company_id, project_id, item_no, period, quantity, note, created_by)
        VALUES (${companyId}, ${projectId}, ${dto.itemNo}, ${dto.period}, ${dto.quantity}, ${dto.note ?? null}, ${userId}) RETURNING id`;
      return { id: row.id as string };
    });
  }

  listExecuted(companyId: string, projectId: string): Promise<NexusExecuted[]> {
    return this.db.withTenant(companyId, async (sql) => {
      const rows = await sql`
        SELECT e.id, e.item_no, to_char(e.period, 'YYYY-MM-DD') AS period, e.quantity, e.note, e.status,
               c.first_name || ' ' || c.last_name AS created_by_name, v.first_name || ' ' || v.last_name AS reviewed_by_name
        FROM nexus_executed_quantities e LEFT JOIN users c ON c.id = e.created_by LEFT JOIN users v ON v.id = e.reviewed_by
        WHERE e.project_id = ${projectId} ORDER BY e.period DESC, e.created_at DESC LIMIT 500`;
      return (rows as unknown as NexusExecuted[]).map((r) => ({ ...r, quantity: Number(r.quantity) }));
    });
  }

  /** Approves or rejects a pending adjustment or executed quantity. */
  async review(user: Caller, projectId: string, kind: 'adjustment' | 'executed', id: string, approve: boolean, note?: string) {
    return this.db.withTenant(user.companyId, async (sql) => {
      const [row] = kind === 'adjustment'
        ? await sql`SELECT created_by, status FROM nexus_qs_adjustments WHERE id = ${id} AND project_id = ${projectId} FOR UPDATE`
        : await sql`SELECT created_by, status FROM nexus_executed_quantities WHERE id = ${id} AND project_id = ${projectId} FOR UPDATE`;
      if (!row) throw new NotFoundException('Entry not found.');
      if (row.status !== 'pending') throw new BadRequestException('This entry has already been reviewed.');
      assertSecondPerson(row.createdBy as string | null, user);
      if (kind === 'adjustment') {
        await sql`UPDATE nexus_qs_adjustments SET status = ${approve ? 'approved' : 'rejected'}, reviewed_by = ${user.id}, reviewed_at = NOW(), review_note = ${note ?? null} WHERE id = ${id}`;
      } else {
        await sql`UPDATE nexus_executed_quantities SET status = ${approve ? 'verified' : 'rejected'}, reviewed_by = ${user.id}, reviewed_at = NOW() WHERE id = ${id}`;
      }
      return { reviewed: true };
    });
  }
}
