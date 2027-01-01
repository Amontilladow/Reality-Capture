import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import type { IfcParseJobData, IfcProcessingStage } from '@engineeringos/types';

jest.mock('../storage/storage.service', () => ({ StorageService: class {} }));
jest.mock('./ifc-parser.service', () => ({ IfcParserService: class {} }));
jest.mock('./ifc-fragments.service', () => ({ IfcFragmentsService: class {} }));
jest.mock('./ifc-repository.service', () => ({ IfcRepositoryService: class {} }));
jest.mock('./provenance.util', () => ({
  ...jest.requireActual('./provenance.util'),
  captureGenerationVersions: () => ({ nodeVersion: 'v20', fragmentsVersion: '3.4.6', webIfcVersion: '0.0.77', gitCommit: 'abc' }),
}));

import { IfcProcessingProcessor } from './ifc-processing.processor';
import { IfcReportService } from './ifc-report.service';

Logger.overrideLogger(false);

type Skeleton = { guid: string; ifcType: string };

function setup(opts: {
  elements?: Skeleton[];
  doneStages?: IfcProcessingStage[];
  failElement?: string;
  fragmentsFail?: boolean;
  openFails?: boolean;
} = {}) {
  const elements = opts.elements ?? [
    { guid: 'w1', ifcType: 'IFCWALL' },
    { guid: 'w2', ifcType: 'IFCWALL' },
    { guid: 's1', ifcType: 'IFCSLAB' },
  ];
  const done = new Set(opts.doneStages ?? []);
  const sqlCalls: string[] = [];
  const sql = jest.fn((strings: TemplateStringsArray) => {
    const text = strings.join('?');
    sqlCalls.push(text);
    if (text.includes('FROM bim_spatial_nodes')) return Promise.resolve([{ id: 'sn-db', ifcGuid: 'site-guid' }]);
    if (text.includes('FROM bim_elements')) return Promise.resolve([{ id: 'el-db', ifcGuid: 'w1' }]);
    return Promise.resolve([]);
  });

  const repo = {
    getModel: jest.fn().mockResolvedValue({ id: 'm1', name: 'Tower ARC' }),
    markJobStarted: jest.fn().mockResolvedValue(undefined),
    isStageComplete: jest.fn((_m: unknown, stage: IfcProcessingStage) => done.has(stage)),
    updateProgress: jest.fn().mockResolvedValue(undefined),
    runStage: jest.fn(async (_c: string, _m: string, _s: string, fn: (s: typeof sql) => Promise<void>) => { await fn(sql); }),
    removeStaleResults: jest.fn().mockResolvedValue(undefined),
    insertSpatialNodes: jest.fn().mockResolvedValue(new Map([['site-guid', 'sn1']])),
    insertElementsBatch: jest.fn(async (_s: unknown, _c: string, _m: string, _p: string, batch: { guid: string; properties: Record<string, unknown> }[]) =>
      new Map(batch.map((e) => [e.guid, `id-${e.guid}`]))),
    insertQuantitiesBatch: jest.fn(async (_s: unknown, _c: string, q: unknown[]) => q.length),
    insertMaterialsAndLinks: jest.fn(async (_s: unknown, _c: string, _m: string, mats: unknown[]) => mats.length),
    insertClassifications: jest.fn().mockResolvedValue(undefined),
    insertRelationships: jest.fn(async (_s: unknown, _c: string, _m: string, rels: unknown[]) => rels.length),
    finalize: jest.fn().mockResolvedValue(undefined),
    saveReport: jest.fn().mockResolvedValue(undefined),
    markFailed: jest.fn().mockResolvedValue(undefined),
    markFailedIfUnfinished: jest.fn().mockResolvedValue(undefined),
    shouldStop: jest.fn().mockResolvedValue(false),
  };

  const api = { tag: 'api' };
  const parser = {
    openModel: opts.openFails ? jest.fn().mockRejectedValue(new Error('bad IFC header')) : jest.fn().mockResolvedValue({ api, modelId: 7 }),
    walkHierarchy: jest.fn().mockResolvedValue({
      spatialNodes: [
        { ifcGuid: 'site-guid', ifcType: 'IFCSITE' },
        { ifcGuid: 'b-guid', ifcType: 'IFCBUILDING' },
        { ifcGuid: 'l1', ifcType: 'IFCBUILDINGSTOREY' },
        { ifcGuid: 'l2', ifcType: 'IFCBUILDINGSTOREY' },
        { ifcGuid: 'sp1', ifcType: 'IFCSPACE' },
      ],
      elementSkeletons: elements,
      spatialNodeGuidByElement: new Map(),
      guidByExpressId: new Map(),
      aggregatesRelationships: [{ r: 1 }],
      containedInStructureRelationships: [{ r: 2 }, { r: 3 }],
    }),
    extractElement: jest.fn(async (_a: unknown, _id: number, sk: Skeleton) => {
      if (sk.guid === opts.failElement) throw new Error('no geometry');
      return {
        element: { guid: sk.guid, properties: { Name: sk.guid, LoadBearing: true } },
        quantities: [{ q: sk.guid }],
        materials: [{ m: sk.guid }],
        elementMaterials: [],
      };
    }),
    getClassifications: jest.fn().mockResolvedValue([{ c: 1 }]),
    getVoidsAndFills: jest.fn().mockResolvedValue([{ r: 4 }]),
    closeModel: jest.fn(),
  };

  const fragBytes = new Uint8Array([1, 2, 3, 4]);
  const fragments = {
    generate: opts.fragmentsFail ? jest.fn().mockRejectedValue(new Error('wasm missing')) : jest.fn().mockResolvedValue(fragBytes),
  };
  const storage = {
    download: jest.fn().mockResolvedValue(new Uint8Array([9, 9, 9])),
    generateFragmentsKey: jest.fn((c: string, p: string, m: string) => `${c}/bim-fragments/${p}/${m}.frag`),
    upload: jest.fn().mockResolvedValue(undefined),
  };
  const report = new IfcReportService();
  const buildSpy = jest.spyOn(report, 'build');

  const processor = new IfcProcessingProcessor(storage as never, parser as never, fragments as never, repo as never, report);
  const job = {
    data: { modelId: 'm1', companyId: 'c1', projectId: 'p1', storageKey: 'c1/ifc/m1.ifc' },
    progress: jest.fn().mockResolvedValue(undefined),
  } as unknown as Job<IfcParseJobData> & { progress: jest.Mock };

  return { processor, job, repo, parser, fragments, storage, buildSpy, sql, sqlCalls, api };
}

describe('IfcProcessingProcessor.handle', () => {
  it('runs every stage and finalizes a successful import', async () => {
    const t = setup();
    await t.processor.handle(t.job);

    expect(t.repo.markJobStarted).toHaveBeenCalledWith('c1', 'm1');
    expect(t.storage.download).toHaveBeenCalledWith('c1/ifc/m1.ifc');
    const stages = t.repo.updateProgress.mock.calls.map((c) => c[2]);
    expect(stages).toEqual([
      'downloading', 'parsing', 'extracting_hierarchy', 'extracting_properties',
      'extracting_materials', 'extracting_classifications', 'extracting_relationships',
      'generating_fragments', 'uploading_fragments', 'finalizing',
    ]);
    expect(t.repo.updateProgress).toHaveBeenLastCalledWith('c1', 'm1', 'finalizing', 100);
    expect(t.repo.updateProgress.mock.calls[0][3]).toBe(9); // 1 of 11 stages

    expect(t.repo.removeStaleResults).toHaveBeenCalledWith(t.sql, 'c1', 'm1', ['site-guid', 'b-guid', 'l1', 'l2', 'sp1'], ['w1', 'w2', 's1']);
    expect(t.storage.upload).toHaveBeenCalledWith('c1/bim-fragments/p1/m1.frag', expect.any(Uint8Array), 'application/octet-stream');

    const finalized = t.repo.finalize.mock.calls[0][2];
    expect(finalized).toMatchObject({
      status: 'ready',
      elementCount: 3,
      elementsSkipped: 0,
      fragmentsStorageKey: 'c1/bim-fragments/p1/m1.frag',
      sourceSizeBytes: 3,
      fragmentsSizeBytes: 4,
      generationWebIfcVersion: '0.0.77',
      generationGitCommit: 'abc',
    });
    expect(finalized.sourceSha256).toMatch(/^[0-9a-f]{64}$/);

    const reportInput = t.buildSpy.mock.calls[0][0];
    expect(reportInput).toMatchObject({
      status: 'SUCCESS',
      modelName: 'Tower ARC',
      elementsProcessed: 3,
      spatialCounts: { sites: 1, buildings: 1, storeys: 2, spaces: 1 },
      objectCounts: { IFCWALL: 2, IFCSLAB: 1 },
      propertiesExtracted: 6,
      quantitiesExtracted: 3,
      materialsExtracted: 3,
      relationshipsExtracted: 4,
      fragmentsGenerated: true,
      errors: [],
    });
    expect(t.repo.saveReport).toHaveBeenCalledWith('c1', 'm1', expect.stringContaining('IFC Import Report'), expect.any(Object), 'SUCCESS');
    expect(t.parser.closeModel).toHaveBeenCalledWith(t.api, 7);
    expect(t.repo.markFailed).not.toHaveBeenCalled();
  });

  it('marks the import PARTIAL when an element cannot be extracted', async () => {
    const t = setup({ failElement: 'w2' });
    await t.processor.handle(t.job);
    const input = t.buildSpy.mock.calls[0][0];
    expect(input.status).toBe('PARTIAL');
    expect(input.elementsSkipped).toBe(1);
    expect(input.elementsProcessed).toBe(2);
    expect(input.warnings).toContainEqual(expect.stringContaining('Not imported: IFCWALL with GlobalId w2'));
    expect(input.warnings.join(' ')).not.toContain('no geometry');
    expect(t.repo.saveReport.mock.calls[0][4]).toBe('PARTIAL');
    expect(t.repo.finalize.mock.calls[0][2].elementsSkipped).toBe(1);
  });

  it('writes elements in batches of 200', async () => {
    const elements = Array.from({ length: 450 }, (_, i) => ({ guid: `e${i}`, ifcType: 'IFCBEAM' }));
    const t = setup({ elements });
    await t.processor.handle(t.job);
    const sizes = t.repo.insertElementsBatch.mock.calls.map((c) => (c[4] as unknown[]).length);
    expect(sizes).toEqual([200, 200, 50]);
    expect(t.buildSpy.mock.calls[0][0].objectCounts).toEqual({ IFCBEAM: 450 });
  });

  it('keeps going without fragments when fragment generation fails', async () => {
    const t = setup({ fragmentsFail: true });
    await t.processor.handle(t.job);
    expect(t.storage.upload).not.toHaveBeenCalled();
    const finalized = t.repo.finalize.mock.calls[0][2];
    expect(finalized.status).toBe('ready');
    expect(finalized.fragmentsStorageKey).toBeUndefined();
    expect(finalized.warnings).toContainEqual(expect.stringContaining('Elements and properties were imported'));
    expect(finalized.warnings.join(' ')).not.toContain('wasm');
    expect(t.buildSpy.mock.calls[0][0].fragmentsGenerated).toBe(false);
    expect(t.buildSpy.mock.calls[0][0].status).toBe('SUCCESS');
  });

  it('keeps writing real progress to the row while elements are being read', async () => {
    const t = setup();
    let now = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => (now += 3000));
    await t.processor.handle(t.job);
    clock.mockRestore();
    const during = t.repo.updateProgress.mock.calls.filter((c) => c[2] === 'extracting_properties').map((c) => c[3]);
    expect(during.length).toBeGreaterThan(1);
    expect(during).toEqual([...during].sort((a, b) => a - b));
    expect(Math.max(...during)).toBe(55); // the end of the properties/quantities/materials stretch
  });

  it('skips stages already completed on a resumed job', async () => {
    const t = setup({
      doneStages: [
        'extracting_hierarchy', 'extracting_properties', 'extracting_quantities', 'extracting_materials',
        'extracting_classifications', 'extracting_relationships', 'generating_fragments', 'uploading_fragments',
      ],
    });
    await t.processor.handle(t.job);
    expect(t.repo.runStage).not.toHaveBeenCalled();
    expect(t.parser.extractElement).not.toHaveBeenCalled();
    expect(t.fragments.generate).not.toHaveBeenCalled();
    expect(t.repo.updateProgress.mock.calls.map((c) => c[2])).toEqual(['downloading', 'parsing', 'finalizing']);
    expect(t.repo.finalize).toHaveBeenCalled();
    expect(t.buildSpy.mock.calls[0][0].elementsProcessed).toBe(3);
  });

  it('re-reads stored element ids when classifications run alone on a resume', async () => {
    const t = setup({
      doneStages: [
        'extracting_hierarchy', 'extracting_properties', 'extracting_quantities', 'extracting_materials',
        'extracting_relationships', 'generating_fragments', 'uploading_fragments',
      ],
    });
    await t.processor.handle(t.job);
    expect(t.repo.runStage).toHaveBeenCalledTimes(1);
    expect(t.repo.runStage.mock.calls[0][2]).toBe('extracting_classifications');
    expect(t.sqlCalls.some((s) => s.includes('SELECT id, ifc_guid FROM bim_elements'))).toBe(true);
    expect(t.sqlCalls.some((s) => s.includes('DELETE FROM bim_element_classifications'))).toBe(true);
    expect(t.repo.insertClassifications).toHaveBeenCalledWith(t.sql, 'c1', [{ c: 1 }], new Map([['w1', 'el-db']]));
  });

  it('marks the model failed, saves a FAILED report and rethrows when parsing fails', async () => {
    const t = setup({ openFails: true });
    await expect(t.processor.handle(t.job)).rejects.toThrow('bad IFC header');
    expect(t.repo.markFailed).toHaveBeenCalledWith('c1', 'm1', expect.stringContaining('could not be read as an IFC model'));
    expect(t.repo.finalize).not.toHaveBeenCalled();
    const input = t.buildSpy.mock.calls[0][0];
    expect(input.status).toBe('FAILED');
    expect(input.errors).toEqual([expect.stringContaining('could not be read as an IFC model')]);
    expect(input.fragmentsGenerated).toBe(false);
    expect(t.repo.saveReport.mock.calls[0][4]).toBe('FAILED');
    expect(t.parser.closeModel).not.toHaveBeenCalled();
  });

  it('still rethrows the original error when saving the failure report fails', async () => {
    const t = setup({ openFails: true });
    t.repo.saveReport.mockRejectedValue(new Error('db down'));
    await expect(t.processor.handle(t.job)).rejects.toThrow('bad IFC header');
  });
});

describe('IfcProcessingProcessor.handle, when the model is being deleted', () => {
  const expectQuietStop = (t: ReturnType<typeof setup>) => {
    expect(t.repo.markFailedIfUnfinished).toHaveBeenCalledWith('c1', 'm1', 'stop-for-delete', expect.stringContaining('being deleted'));
    expect(t.repo.markFailed).not.toHaveBeenCalled();
    expect(t.repo.finalize).not.toHaveBeenCalled();
    expect(t.repo.saveReport).not.toHaveBeenCalled();
    expect(t.storage.upload).not.toHaveBeenCalled();
  };

  it('does not start a job whose model is already gone, and does not fail it either', async () => {
    const t = setup();
    t.repo.shouldStop.mockResolvedValue(true);
    await expect(t.processor.handle(t.job)).resolves.toBeUndefined();
    expect(t.storage.download).not.toHaveBeenCalled();
    expectQuietStop(t);
  });

  it('leaves the element stage by an error, so that its transaction rolls back, without a retry', async () => {
    const t = setup();
    let stageError: unknown;
    t.repo.runStage.mockImplementation(async (_c, _m, stage, fn) => {
      if (stage === 'extracting_properties') t.repo.shouldStop.mockResolvedValue(true);
      try { await fn(t.sql); } catch (e) { stageError = e; throw e; }
    });
    let now = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => (now += 3000));
    await expect(t.processor.handle(t.job)).resolves.toBeUndefined();
    clock.mockRestore();
    expect(stageError).toBeInstanceOf(Error);
    expect(t.parser.closeModel).toHaveBeenCalled();
    expectQuietStop(t);
  });

  it('does not store a 3D view for a model deleted while the view was built', async () => {
    const t = setup();
    t.fragments.generate.mockImplementation(async () => { t.repo.shouldStop.mockResolvedValue(true); return new Uint8Array([1]); });
    await t.processor.handle(t.job);
    expectQuietStop(t);
  });

  it('still fails and retries on a real error when nobody is deleting', async () => {
    const t = setup({ openFails: true });
    t.repo.shouldStop.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockRejectedValue(new Error('db down'));
    await expect(t.processor.handle(t.job)).rejects.toThrow('bad IFC header');
  });
});

describe('IfcProcessingProcessor.onJobFailed', () => {
  const run = async (state: string, message: string) => {
    const { processor, repo } = setup();
    const job = { id: 'm1:1', data: { companyId: 'c1', modelId: 'm1' }, getState: async () => state };
    await (processor as unknown as { onJobFailed(j: unknown, e: Error): Promise<void> }).onJobFailed(job, new Error(message));
    return repo.markFailedIfUnfinished;
  };

  it('records a job Bull gave up on after the worker died', async () => {
    const mark = await run('failed', 'job stalled more than allowable limit');
    expect(mark).toHaveBeenCalledWith('c1', 'm1', 'm1:1', expect.stringContaining('ran out of memory'));
  });

  it('keeps the real reason for any other final failure', async () => {
    const mark = await run('failed', 'Promise timed out');
    expect(mark).toHaveBeenCalledWith('c1', 'm1', 'm1:1', 'Promise timed out');
  });

  it('waits while Bull still has attempts left', async () => {
    expect(await run('delayed', 'boom')).not.toHaveBeenCalled();
  });
});
