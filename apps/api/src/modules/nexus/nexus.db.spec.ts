/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles and loosely typed DB rows */
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { int8AsNumber } from '../../database/database.module';
import { NexusFilesService } from './nexus-files.service';
import { NexusPlanningService } from './nexus-planning.service';
import { NexusBimService } from './nexus-bim.service';
import { NexusQsService } from './nexus-qs.service';
import { NexusStageService } from './nexus-stage.service';
import { NexusBuildingService } from './nexus-building.service';
import { sampleBoq, sampleXer } from './test-fixtures';

// Real SQL and RLS as the app_user role. Runs only against a disposable local database.
const APP_URL = process.env.NEXUS_PG_URL;
const ADMIN_URL = process.env.NEXUS_PG_ADMIN_URL;
const suite = APP_URL && ADMIN_URL ? describe : describe.skip;
for (const u of [APP_URL, ADMIN_URL]) {
  if (u && !(['localhost', '127.0.0.1'].includes(new URL(u).hostname) && /scratch|test/i.test(new URL(u).pathname))) {
    throw new Error('NEXUS database tests need a local database whose name contains "scratch" or "test".');
  }
}

suite('NEXUS against Postgres', () => {
  const options = { transform: postgres.camel, types: { bigint: int8AsNumber }, onnotice: () => {} } as const;
  let app: postgres.Sql<any>;
  let admin: postgres.Sql<any>;
  const company = randomUUID();
  const other = randomUUID();
  const project = randomUUID();
  const planner = { id: randomUUID(), companyId: company, companyRole: 'project_manager' };
  const reviewer = { id: randomUUID(), companyId: company, companyRole: 'project_manager' };
  const files = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => files.get(k)?.length ?? null,
    download: async (k: string) => files.get(k)!,
    deleteIfExists: async () => {},
  };
  const put = (name: string, body: Buffer) => {
    const key = `${company}/nexus/${project}/${randomUUID()}.${name.split('.').pop()}`;
    files.set(key, body);
    return { storageKey: key, fileName: name };
  };
  let planning: NexusPlanningService;
  let bim: NexusBimService;
  let qs: NexusQsService;
  let stages: NexusStageService;
  let buildingsService: NexusBuildingService;

  async function addModel(name: string, volumes: Record<string, number>, createdAt: string): Promise<string> {
    const id = randomUUID();
    await admin`INSERT INTO bim_models (id, company_id, project_id, name, status, uploaded_by, element_count, created_at)
      VALUES (${id}, ${company}, ${project}, ${name}, 'ready', ${planner.id}, ${Object.keys(volumes).length}, ${createdAt})`;
    for (const [guid, volume] of Object.entries(volumes)) {
      const [e] = await admin`INSERT INTO bim_elements (company_id, model_id, project_id, ifc_guid, ifc_type) VALUES (${company}, ${id}, ${project}, ${guid}, 'IFCCOLUMN') RETURNING id`;
      await admin`INSERT INTO bim_element_quantities (element_id, company_id, quantity_set, name, value, unit) VALUES (${e.id}, ${company}, 'Qto', 'NetVolume', ${volume}, 'm3')`;
    }
    return id;
  }
  const G1 = '1'.repeat(22);
  const G2 = '2'.repeat(22);
  const G3 = '3'.repeat(22);

  beforeAll(async () => {
    app = postgres(APP_URL!, options);
    admin = postgres(ADMIN_URL!, options);
    await admin`INSERT INTO companies (id, name, slug) VALUES (${company}, 'Nexus Test', ${`nexus-${company}`}), (${other}, 'Other', ${`nexus-${other}`})`;
    for (const u of [planner, reviewer]) {
      await admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${u.id}, ${company}, ${`${u.id}@a.test`}, 'N', 'T', 'project_manager')`;
    }
    await admin`INSERT INTO projects (id, company_id, name, created_by) VALUES (${project}, ${company}, 'Tower', ${planner.id})`;
    const db = new DatabaseService(app as any);
    const nexusFiles = new NexusFilesService(storage as any);
    planning = new NexusPlanningService(db, nexusFiles);
    bim = new NexusBimService(db);
    stages = new NexusStageService(db, bim);
    buildingsService = new NexusBuildingService(db, bim, stages);
    qs = new NexusQsService(db, nexusFiles, bim, stages);
  });
  afterAll(async () => {
    await app?.end();
    await admin?.end();
  });

  it('imports a P6 XER as a revision, keeps Activity IDs and computes the critical path on the calendar', async () => {
    const imported = await planning.importSchedule(company, project, planner.id, put('demo.xer', Buffer.from(sampleXer())));
    expect(imported).toMatchObject({ revisionNo: 1, activities: 4, relationships: 4 });
    const s = await planning.getSchedule(company, project, imported.id);
    const by = Object.fromEntries(s.activities.map((a) => [a.code, a]));
    expect(by.A1000).toMatchObject({ earlyStart: '2026-01-05 08:00', earlyFinish: '2026-01-12 16:00', isCritical: true });
    expect(by.A1010).toMatchObject({ earlyFinish: '2026-01-15 16:00', totalFloatD: 0 });
    expect(by.A1020).toMatchObject({ totalFloatD: 2, isCritical: false, isNearCritical: true });
    expect(by.M1000.earlyFinish).toBe('2026-01-15 16:00');
    expect(s.criticalDifferences).toEqual([]);
    expect(s.wbs.map((w) => w.code)).toEqual(['DEMO', 'STR']);
  });

  it('never overwrites a baseline: a re-import is a new revision that can be compared with it', async () => {
    const [first] = await planning.listRevisions(company, project);
    await planning.approveBaseline(company, project, first.id, planner.id);
    await expect(planning.approveBaseline(company, project, first.id, planner.id)).rejects.toThrow(/already/);
    const second = await planning.importSchedule(company, project, planner.id, put('update.xer', Buffer.from(sampleXer({ bHours: 48 }))));
    const diff = await planning.compare(company, project, first.id, second.id);
    expect(diff.changed.map((c) => c.code)).toEqual(['A1010', 'A1020', 'M1000'].filter((c) => diff.changed.some((x) => x.code === c)));
    expect(diff.changed.find((c) => c.code === 'A1010')!.fields).toEqual(['duration', 'finish']);
    const overview = await planning.overview(company, project);
    expect(overview.baseline!.revisionNo).toBe(1);
    expect(overview.finishVarianceDays).toBeGreaterThan(0);
  });

  it('measures planned progress at the date of the latest progress update', async () => {
    const before = await planning.overview(company, project);
    await planning.addProgress(company, project, planner.id, { activityCode: 'A1000', asOf: '2026-01-13', pct: 100, actualStart: '2026-01-05', actualFinish: '2026-01-12' });
    const after = await planning.overview(company, project);
    expect(after.plannedPercent!).toBeGreaterThan(before.plannedPercent!);
    expect(after.actuals[after.actuals.length - 1].date).toBe('2026-01-13');
  });

  it('keeps a recorded start and refuses progress that would be ignored or is in the future', async () => {
    const [latest] = await planning.listRevisions(company, project);
    await planning.addProgress(company, project, planner.id, { activityCode: 'A1010', asOf: '2026-01-14', pct: 20, actualStart: '2026-01-13' });
    await planning.addProgress(company, project, planner.id, { activityCode: 'A1010', asOf: '2026-01-15', pct: 50 });
    const s = await planning.getSchedule(company, project, latest.id);
    expect(s.activities.find((a) => a.code === 'A1010')).toMatchObject({ pct: 50, actualStart: '2026-01-13' });
    expect(s.health.find((h) => h.key === 'future_actuals')!.count).toBe(0);
    await expect(planning.addProgress(company, project, planner.id, { activityCode: 'A1010', asOf: '2026-01-02', pct: 10 })).rejects.toThrow(/status date/);
    await expect(planning.addProgress(company, project, planner.id, { activityCode: 'A1010', asOf: '2999-01-01', pct: 10 })).rejects.toThrow(/future/);
    await expect(planning.addProgress(company, project, planner.id, { activityCode: 'A1010', asOf: '2026-01-15', pct: 10, actualStart: '2026-01-16' })).rejects.toThrow(/after the "as of"/);
  });

  it('imports a BOQ, maps elements once only, and applies a reviewed adjustment without touching the IFC quantity', async () => {
    const boq = await qs.importBoq(company, project, planner.id, put('boq.xlsx', await sampleBoq([['C.1', 'Columns', 'm3', 10, 100], ['C.2', 'Other concrete', 'm3', 1, 50]])));
    expect(boq.items).toBe(2);
    await qs.approveBoq(company, project, boq.id, planner.id);
    const model = await addModel('Structure R1', { [G1]: 4, [G2]: 5 }, '2026-01-01');

    const linked = await bim.linkBoq(company, project, planner.id, { modelId: model, guids: [G1, G2], itemNo: 'C.1', quantityName: 'NetVolume' });
    expect(linked.linked).toBe(2);
    const duplicate = await bim.linkBoq(company, project, planner.id, { modelId: model, guids: [G1], itemNo: 'C.2', quantityName: 'NetVolume' });
    expect(duplicate).toEqual({ linked: 0, alreadyMeasured: [{ ifcGuid: G1, itemNo: 'C.1' }] });

    const elements = await qs.itemElements(company, project, 'C.1');
    const g1 = elements.find((e) => e.ifcGuid === G1)!;
    const adjustment = await qs.addAdjustment(company, project, planner.id, { itemNo: 'C.1', linkId: g1.linkId, adjustedQty: 3, reason: 'Opening deducted' });
    await expect(qs.review(planner, project, 'adjustment', adjustment.id, true)).rejects.toThrow(/Someone else/);
    let line = (await qs.costSummary(company, project)).lines[0];
    expect(line).toMatchObject({ modelQty: 9, pendingAdjustments: 1 });
    await qs.review(reviewer, project, 'adjustment', adjustment.id, true);
    line = (await qs.costSummary(company, project)).lines[0];
    expect(line).toMatchObject({ contractQty: 10, modelQty: 8, modelValue: 800, costVariance: -200, executedQty: 0, unitWarning: null });
    const [raw] = await admin`SELECT q.value FROM bim_element_quantities q JOIN bim_elements e ON e.id = q.element_id WHERE e.model_id = ${model} AND e.ifc_guid = ${G1}`;
    expect(Number(raw.value)).toBe(4);
  });

  it('does not report unknown units for a mapped element that has no quantity', async () => {
    const [model] = await bim.listModels(company, project);
    const bare = '4'.repeat(22);
    await admin`INSERT INTO bim_elements (company_id, model_id, project_id, ifc_guid, ifc_type) VALUES (${company}, ${model.id}, ${project}, ${bare}, 'IFCCOLUMN')`;
    await bim.linkBoq(company, project, planner.id, { modelId: model.id, guids: [bare], itemNo: 'C.1', quantityName: 'NetVolume' });
    const line = (await qs.costSummary(company, project)).lines[0];
    expect(line).toMatchObject({ unitWarning: null, exceptions: 1 });
    const [link] = (await qs.itemElements(company, project, 'C.1')).filter((e) => e.ifcGuid === bare);
    await bim.unlink(company, project, planner.id, 'boq', link.linkId);
    await admin`DELETE FROM bim_elements WHERE model_id = ${model.id} AND ifc_guid = ${bare}`;
  });

  it('keeps one measured property per BOQ item and moves the mappings when the rule changes it', async () => {
    const [model] = await bim.listModels(company, project);
    await expect(bim.linkBoq(company, project, planner.id, { modelId: model.id, guids: [G1], itemNo: 'C.1', quantityName: 'Count' })).rejects.toThrow(/measures "NetVolume"/);
    expect(await qs.setRule(company, project, planner.id, { itemNo: 'C.1', quantityName: 'Count' })).toEqual({ saved: true, remapped: 2 });
    expect((await qs.costSummary(company, project)).lines[0]).toMatchObject({ modelQty: 2, elementCount: 2 });
    expect(await qs.setRule(company, project, planner.id, { itemNo: 'C.1', quantityName: 'NetVolume' })).toEqual({ saved: true, remapped: 2 });
    // The approved adjustment still applies once the item is back on the property it was made against.
    expect((await qs.costSummary(company, project)).lines[0]).toMatchObject({ modelQty: 8, elementCount: 2 });
  });

  it('earns reinforcement alone, pays it only once verified, and keeps undone marks as history', async () => {
    const [model] = await bim.listModels(company, project);
    const before = (await qs.costSummary(company, project)).lines[0];
    await stages.mark(company, project, planner.id, { modelId: model.id, guids: [G1], stage: 'rebar', groupKey: 'slab', doneOn: '2026-01-20' });
    expect((await qs.costSummary(company, project)).lines[0].stageQty).toBe(0);
    expect(await stages.verify({ id: planner.id, companyId: company, companyRole: 'member' }, project, model.id)).toEqual({ verified: 0, leftForSomeoneElse: 1 });
    expect(await stages.verify({ id: planner.id, companyId: company, companyRole: 'super_admin' }, project, model.id)).toEqual({ verified: 1, leftForSomeoneElse: 0 });
    const after = (await qs.costSummary(company, project)).lines[0];
    expect(after.stageQty).toBeGreaterThan(0);
    expect(after.executedQty).toBeCloseTo(before.executedQty + after.stageQty, 3);
    // Same mark again changes nothing and keeps the verification.
    expect(await stages.mark(company, project, planner.id, { modelId: model.id, guids: [G1], stage: 'rebar', groupKey: 'slab', doneOn: '2026-01-20' })).toEqual({ marked: 0, removed: 0 });
    await expect(stages.setGroup(company, project, planner.id, 'steel', [{ key: 'delivered', label: 'Delivered', share: 50 }, { key: 'erected', label: 'Erected', share: 70 }])).rejects.toThrow(/adding to 100/);
    // A renamed stage keeps its key; a stage with marked work cannot be removed.
    const rows = (await stages.getGroups(company, project)).find((g) => g.key === 'slab')!.stages;
    await stages.setGroup(company, project, planner.id, 'slab', rows.map((r) => (r.key === 'rebar' ? { ...r, label: 'Steel fixing' } : r)));
    expect((await stages.getGroups(company, project)).find((g) => g.key === 'slab')!.stages[1]).toMatchObject({ key: 'rebar', label: 'Steel fixing' });
    await expect(stages.setGroup(company, project, planner.id, 'slab', [{ label: 'All in', share: 100 }])).rejects.toThrow(/already marked/);
    await stages.setDiscipline(company, project, planner.id, model.id, 'mep');
    expect((await stages.elementGroups(company, project, model.id)).discipline).toBe('mep');
    expect(await stages.mark(company, project, planner.id, { modelId: model.id, guids: [G1], stage: 'rebar', groupKey: 'slab', doneOn: '2026-01-20', remove: true })).toEqual({ marked: 0, removed: 1 });
    expect((await qs.costSummary(company, project)).lines[0].stageQty).toBe(0);
  });

  it('assigns models to buildings and summarises progress by building', async () => {
    const buildings = buildingsService;
    const [model] = await bim.listModels(company, project);
    await expect(buildings.setBuilding(company, project, model.id, '00000000-0000-4000-8000-000000000000')).rejects.toThrow(/not part of this project/);
    const [b] = await admin`INSERT INTO buildings (project_id, company_id, name) VALUES (${project}, ${company}, 'Villa 7') RETURNING id`;
    await buildings.setBuilding(company, project, model.id, b.id as string);
    expect((await bim.listModels(company, project))[0].buildingId).toBe(b.id);
    await bim.linkActivity(company, project, planner.id, { modelId: model.id, guids: [G1], activityCode: 'A1000' });
    const row = (await buildings.progress(company, project, '2027-01-01')).find((r) => r.buildingId === b.id)!;
    expect(row).toMatchObject({ name: 'Villa 7', elements: 1, plannedPct: 100, actualPct: 0 });
    await expect(buildings.copyLinks(company, project, planner.id, model.id, { fromModelId: model.id })).rejects.toThrow(/different model/);
    await admin`DELETE FROM nexus_activity_links WHERE project_id = ${project}`;
  });

  it('counts only verified executed quantities', async () => {
    const entry = await qs.addExecuted(company, project, planner.id, { itemNo: 'C.1', period: '2026-01-31', quantity: 2 });
    expect((await qs.costSummary(company, project)).totals.executedValue).toBe(0);
    await qs.review(reviewer, project, 'executed', entry.id, true);
    const summary = await qs.costSummary(company, project);
    expect(summary.totals.executedValue).toBe(200);
    expect(summary.monthly).toEqual([{ month: '2026-01', value: 200, cumulative: 200 }]);
    expect((await qs.exportMeasurement(company, project)).length).toBeGreaterThan(1000);
  });

  it('carries mappings to a new model revision and flags removed and changed elements', async () => {
    const [r1] = await bim.listModels(company, project);
    const r2 = await addModel('Structure R2', { [G1]: 6, [G3]: 1 }, '2026-02-01');
    await bim.setSeries(company, project, planner.id, r2, r1.id);
    const diff = await bim.compareModels(company, project, r1.id, r2);
    expect(diff).toMatchObject({ added: [G3], removed: [G2], modified: [G1] });
    const states = Object.fromEntries((await qs.itemElements(company, project, 'C.1')).map((e) => [e.ifcGuid, e.state]));
    // G1 changed from 4 to 6, so its approved adjustment is not carried over.
    expect(states).toEqual({ [G1]: 'superseded', [G2]: 'removed' });
    expect((await qs.costSummary(company, project)).lines[0]).toMatchObject({ modelQty: 6, exceptions: 2 });
    const page = await bim.elements(company, project, r2, { mapped: 'unmapped' });
    expect(page.elements.map((e) => e.ifcGuid)).toEqual([G3]);
  });

  it('links activities to elements for 4D', async () => {
    const [model] = await bim.listModels(company, project);
    expect(await bim.linkActivity(company, project, planner.id, { modelId: model.id, guids: [G1, G3], activityCode: 'A1010' })).toEqual({ linked: 2 });
    const sim = await planning.simulation(company, project, model.seriesId);
    expect(sim.activities).toHaveLength(1);
    expect(sim.activities[0].guids.sort()).toEqual([G1, G3]);
    await expect(bim.linkActivity(company, project, planner.id, { modelId: model.id, guids: [G1], activityCode: 'NOPE' })).rejects.toThrow(/No activity/);
  });

  it('is invisible to another company', async () => {
    await expect(planning.overview(other, project)).rejects.toThrow(/not found/i);
    expect(await planning.listRevisions(other, project)).toEqual([]);
    expect(await bim.listModels(other, project)).toEqual([]);
    await expect(planning.importSchedule(company, project, planner.id, { storageKey: `${other}/nexus/${project}/x.xer`, fileName: 'x.xer' })).rejects.toThrow();
  });
});
