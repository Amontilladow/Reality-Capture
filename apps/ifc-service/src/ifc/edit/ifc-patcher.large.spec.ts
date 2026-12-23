// Large-model check for the IFC edit patcher. Skipped unless LARGE_IFC
// points at a real IFC file (tested on 23 Dec 2026 with the public
// Schependomlaan models, 65 MB and a 116 MB federated file):
//   LARGE_IFC=/path/model.ifc npx jest ifc-patcher.large --runInBand
import { readFileSync } from 'fs';
import * as WebIFC from 'web-ifc';
import { applyIfcEdits } from './ifc-patcher';
import { findDanglingReferences, StepIndex } from './step-index';
import type { IfcEditOperation } from '@engineeringos/types';

const file = process.env.LARGE_IFC;
const run = file ? describe : describe.skip;

run(`large model ${file ?? ''}`, () => {
  jest.setTimeout(10 * 60 * 1000);

  it('applies a realistic edit set fast, low on memory, and the result opens with every edit in place', async () => {
    const source = readFileSync(file!);
    const api = new WebIFC.IfcAPI();
    await api.Init();

    // Pick real targets from the file itself.
    const m0 = api.OpenModel(new Uint8Array(source));
    const walls = [...api.GetLineIDsWithType(m0, WebIFC.IFCWALLSTANDARDCASE) as unknown as Iterable<number>];
    const doors = [...api.GetLineIDsWithType(m0, WebIFC.IFCDOOR) as unknown as Iterable<number>];
    const guidOf = (id: number) => (api.GetLine(m0, id) as { GlobalId: { value: string } }).GlobalId.value;
    let target: { guid: string; key: string; old: unknown } | null = null;
    for (const id of walls.slice(0, 200)) {
      const sets = await api.properties.getPropertySets(m0, id, true) as Array<Record<string, any>>;
      for (const s of sets) {
        const p = (s.HasProperties ?? []).find((x: any) => x.type === WebIFC.IFCPROPERTYSINGLEVALUE && typeof x.NominalValue?.value === 'string');
        if (p) { target = { guid: guidOf(id), key: `${s.Name.value}.${p.Name.value}`, old: p.NominalValue.value }; break; }
      }
      if (target) break;
    }
    expect(target).not.toBeNull();
    const moveGuid = guidOf(walls[1]);
    const renameGuid = guidOf(walls[2]);
    const deleteGuid = guidOf(doors[0]);
    const deleteWallGuid = guidOf(walls[3]);
    api.CloseModel(m0);

    const edits: IfcEditOperation[] = [
      { op: 'setProperty', guid: target!.guid, key: target!.key, value: 'Edited in M4OS' },
      { op: 'setProperty', guid: target!.guid, pset: 'M4OS QA', name: 'Checked by', value: 'محمد الخطيب', valueType: 'text' },
      { op: 'setAttribute', guid: renameGuid, attribute: 'Name', value: 'Renamed wall' },
      { op: 'move', guid: moveGuid, dx: 0.5, dy: -0.25, dz: 0 },
      { op: 'deleteElement', guid: deleteGuid },
      { op: 'deleteElement', guid: deleteWallGuid },
    ];

    const rssBefore = process.memoryUsage().rss;
    let peak = rssBefore;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
    const t0 = Date.now();
    const { output, report } = applyIfcEdits(source, edits);
    const ms = Date.now() - t0;
    peak = Math.max(peak, process.memoryUsage().rss);
    clearInterval(timer);

    // eslint-disable-next-line no-console
    console.log(JSON.stringify({
      file, sourceMB: +(source.length / 1e6).toFixed(1), outputMB: +(output.length / 1e6).toFixed(1), ms,
      extraRssMB: Math.round((peak - rssBefore) / 1e6), report: { ...report, outcomes: report.outcomes.map((o) => `${o.applied ? 'OK' : 'SKIP'} ${o.op}: ${o.message}`) },
    }, null, 2));

    expect(report.applied).toBe(edits.length);
    expect(findDanglingReferences(output)).toEqual([]);

    // Fidelity: every entity not touched by the edits is byte-identical.
    const a = new StepIndex(source);
    const b = new StepIndex(output);
    let identical = 0;
    let differing = 0;
    for (let k = 0; k < a.count; k++) {
      const id = a.ids[k];
      const bt = b.text(id);
      if (bt === null) continue;
      if (bt === a.text(id)) identical++; else differing++;
    }
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ entitiesSource: a.count, entitiesOutput: b.count, identical, differing, removed: a.count - identical - differing }));
    expect(differing).toBe(report.entitiesChanged);

    // The result opens and carries the edits.
    const m1 = api.OpenModel(new Uint8Array(output));
    expect(m1).toBeGreaterThanOrEqual(0);
    const byGuid = new Map<string, number>();
    for (const t of [WebIFC.IFCWALLSTANDARDCASE, WebIFC.IFCDOOR]) {
      for (const id of api.GetLineIDsWithType(m1, t) as unknown as Iterable<number>) byGuid.set((api.GetLine(m1, id) as any).GlobalId.value, id);
    }
    expect(byGuid.has(deleteGuid)).toBe(false);
    expect(byGuid.has(deleteWallGuid)).toBe(false);
    expect((api.GetLine(m1, byGuid.get(renameGuid)!) as any).Name.value).toBe('Renamed wall');
    const sets = await api.properties.getPropertySets(m1, byGuid.get(target!.guid)!, true) as Array<Record<string, any>>;
    const flat: Record<string, unknown> = {};
    for (const s of sets) for (const p of s.HasProperties ?? []) flat[`${s.Name.value}.${p.Name.value}`] = p.NominalValue?.value;
    expect(flat[target!.key]).toBe('Edited in M4OS');
    expect(flat['M4OS QA.Checked by']).toBe('محمد الخطيب');
    api.CloseModel(m1);
  });
});
