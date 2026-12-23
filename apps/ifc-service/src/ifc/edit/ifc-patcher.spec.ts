import { readFileSync } from 'fs';
import { join } from 'path';
import * as WebIFC from 'web-ifc';
import { applyIfcEdits } from './ifc-patcher';
import { StepIndex, findDanglingReferences } from './step-index';
import { encodeStepString, decodeStepString, formatReal, newIfcGuid, parseEntity, serializeEntity } from './step-text';
import { randomBytes } from 'crypto';

const SOUTH = '3g46_woBL6sugXeY5_WP6n'; // #40, mm units, has 2 openings
const NORTH = '3xUPAVO39FGgNkCUQqf4JV'; // #221
const EAST = '3hw7qrktPAl8j6w3qKhwKm'; // #268, has door opening
const WINDOW = '3lY7vAqg1AOuHmhrmPSRNL';
const DOOR = '0Tif_$wI1FwAwq$OJt24I8';
const TYPE_A = '0WallTypeA000000000001';
const TYPE_B = '0WallTypeB000000000002';

// IfcOpenHouse (real exporter output) plus: an exclusive pset on the south
// wall, a pset SHARED by north + east walls, a wall type with a type pset
// on north + east, a second unused wall type, and an Arabic property name.
function fixture(): Buffer {
  const base = readFileSync(join(__dirname, '../../../test-fixtures/IfcOpenHouse_IFC4.ifc'), 'latin1');
  const extra = [
    "#9001=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);",
    "#9002=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('60'),$);",
    "#9003=IFCPROPERTYSET('0PsetSouth000000000001',#5,'Pset_WallCommon',$,(#9001,#9002));",
    "#9004=IFCRELDEFINESBYPROPERTIES('0RelSouth0000000000001',#5,$,$,(#40),#9003);",
    "#9010=IFCPROPERTYSINGLEVALUE('Width',$,IFCLENGTHMEASURE(200.),$);",
    `#9011=IFCPROPERTYSINGLEVALUE(${encodeStepString('المقاول')},$,IFCLABEL('M4'),$);`,
    "#9012=IFCPROPERTYSET('0PsetShared00000000001',#5,'M4_Data',$,(#9010,#9011));",
    "#9013=IFCRELDEFINESBYPROPERTIES('0RelShared000000000001',#5,$,$,(#221,#268),#9012);",
    "#9020=IFCPROPERTYSINGLEVALUE('ThermalTransmittance',$,IFCTHERMALTRANSMITTANCEMEASURE(0.35),$);",
    "#9021=IFCPROPERTYSET('0PsetType0000000000001',#5,'Pset_WallTypeData',$,(#9020));",
    `#9022=IFCWALLTYPE('${TYPE_A}',#5,'Block 200',$,$,(#9021),$,$,$,.STANDARD.);`,
    `#9023=IFCRELDEFINESBYTYPE('0RelType00000000000001',#5,$,$,(#221,#268),#9022);`,
    `#9024=IFCWALLTYPE('${TYPE_B}',#5,'Block 150',$,$,$,$,$,$,.STANDARD.);`,
  ].join('\n');
  const i = base.indexOf('ENDSEC;', base.indexOf('DATA;'));
  return Buffer.from(base.slice(0, i) + extra + '\n' + base.slice(i), 'latin1');
}

let api: WebIFC.IfcAPI;
beforeAll(async () => {
  api = new WebIFC.IfcAPI();
  await api.Init();
});

function open(buf: Buffer) {
  const id = api.OpenModel(new Uint8Array(buf));
  expect(id).toBeGreaterThanOrEqual(0);
  return id;
}

function expressIdOf(model: number, guid: string): number | null {
  const all = api.GetAllLines(model);
  for (let i = 0; i < all.size(); i++) {
    const line = api.GetLine(model, all.get(i)) as { GlobalId?: { value: string } };
    if (line?.GlobalId?.value === guid) return all.get(i);
  }
  return null;
}

async function props(model: number, guid: string): Promise<Record<string, unknown>> {
  const id = expressIdOf(model, guid)!;
  const sets = [...await api.properties.getPropertySets(model, id, true)] as Array<Record<string, any>>;
  for (const t of await api.properties.getTypeProperties(model, id, true) as Array<Record<string, any>>) sets.push(...(t.HasPropertySets ?? []));
  const out: Record<string, unknown> = {};
  for (const s of sets as Array<Record<string, any>>) {
    for (const p of (s.HasProperties ?? []) as Array<Record<string, any>>) out[`${s.Name?.value}.${p.Name?.value}`] = p.NominalValue?.value;
  }
  return out;
}

describe('step-text', () => {
  it('round-trips entities byte-for-byte', () => {
    const t = "#12=IFCWALL('3g46_woBL6sugXeY5_WP6n',#5,'It''s a \\X2\\0645\\X0\\ wall',$,$,#65,#42,$,.STANDARD.);";
    expect(serializeEntity(parseEntity(t))).toBe(t);
  });
  it('encodes and decodes non-ASCII text', () => {
    for (const s of ['Wall', "O'Neil", 'C:\\path', 'المقاول', 'mixed مقاول text', 'emoji 🏗']) {
      expect(decodeStepString(encodeStepString(s))).toBe(s);
      expect(/^[\x20-\x7e]*$/.test(encodeStepString(s))).toBe(true);
    }
  });
  it('formats STEP reals with a decimal point', () => {
    expect(formatReal(3000)).toBe('3000.');
    expect(formatReal(0.35)).toBe('0.35');
    expect(formatReal(1e-7)).toBe('1.E-07');
    expect(formatReal(-2.5)).toBe('-2.5');
  });
  it('makes valid 22-character GlobalIds', () => {
    const g = newIfcGuid(randomBytes);
    expect(g).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
  });
});

describe('applyIfcEdits', () => {
  it('copies every untouched entity byte-for-byte', () => {
    const src = fixture();
    const { output, report } = applyIfcEdits(src, [{ op: 'setAttribute', guid: SOUTH, attribute: 'Name', value: 'South wall (edited)' }]);
    expect(report.applied).toBe(1);
    const a = src.toString('latin1').split('\n');
    const b = output.toString('latin1').split('\n');
    expect(b.length).toBe(a.length);
    const diff = a.filter((line, i) => line !== b[i]);
    expect(diff).toHaveLength(1);
    expect(diff[0]).toContain("'South wall'");
    expect(findDanglingReferences(output)).toEqual([]);
  });

  it('edits properties, keeps their IFC types, and opens in web-ifc', async () => {
    const { output, report } = applyIfcEdits(fixture(), [
      { op: 'setProperty', guid: SOUTH, key: 'Pset_WallCommon.FireRating', value: '120' },
      { op: 'setProperty', guid: SOUTH, key: 'Pset_WallCommon.IsExternal', value: 'no' },
      { op: 'setProperty', guid: SOUTH, pset: 'Pset_WallCommon', name: 'AcousticRating', value: 'STC 50' },
      { op: 'setProperty', guid: SOUTH, pset: 'M4 QA', name: 'Inspected', value: true, valueType: 'boolean' },
      { op: 'setAttribute', guid: SOUTH, attribute: 'Description', value: 'جدار جنوبي' },
    ]);
    expect(report.outcomes.map((o) => o.applied)).toEqual([true, true, true, true, true]);
    const m = open(output);
    const p = await props(m, SOUTH);
    expect(p['Pset_WallCommon.FireRating']).toBe('120');
    expect(p['Pset_WallCommon.IsExternal']).toBe(false);
    expect(p['Pset_WallCommon.AcousticRating']).toBe('STC 50');
    expect(p['M4 QA.Inspected']).toBe(true);
    const wall = api.GetLine(m, expressIdOf(m, SOUTH)!) as Record<string, any>;
    expect(wall.Description.value).toBe('جدار جنوبي');
    api.CloseModel(m);
  });

  it('never leaks an edit to elements that share the property set', async () => {
    const { output, report } = applyIfcEdits(fixture(), [
      { op: 'setProperty', guid: NORTH, key: 'M4_Data.Width', value: '250' },
    ]);
    expect(report.applied).toBe(1);
    const m = open(output);
    expect((await props(m, NORTH))['M4_Data.Width']).toBe(250);
    expect((await props(m, EAST))['M4_Data.Width']).toBe(200);
    expect((await props(m, EAST))['M4_Data.المقاول']).toBe('M4');
    expect((await props(m, NORTH))['M4_Data.المقاول']).toBe('M4');
    expect(findDanglingReferences(output)).toEqual([]);
    api.CloseModel(m);
  });

  it('resolves non-ASCII property names', async () => {
    const { output, report } = applyIfcEdits(fixture(), [
      { op: 'setProperty', guid: EAST, key: 'M4_Data.المقاول', value: 'M4 Contracting' },
    ]);
    expect(report.outcomes[0].applied).toBe(true);
    const m = open(output);
    expect((await props(m, EAST))['M4_Data.المقاول']).toBe('M4 Contracting');
    api.CloseModel(m);
  });

  it('edits type properties on the type and says so', async () => {
    const { output, report } = applyIfcEdits(fixture(), [
      { op: 'setProperty', guid: NORTH, key: 'Pset_WallTypeData.ThermalTransmittance', value: 0.28 },
    ]);
    expect(report.outcomes[0].message).toMatch(/type/);
    const m = open(output);
    expect((await props(m, EAST))['Pset_WallTypeData.ThermalTransmittance']).toBeCloseTo(0.28);
    api.CloseModel(m);
  });

  it('rejects a text value for a numeric property and keeps the file unchanged', () => {
    const src = fixture();
    const { output, report } = applyIfcEdits(src, [{ op: 'setProperty', guid: NORTH, key: 'M4_Data.Width', value: 'wide' }]);
    expect(report.applied).toBe(0);
    expect(report.outcomes[0].message).toMatch(/not a number/);
    expect(output.equals(src)).toBe(true);
  });

  it('deletes a property, and the whole set when it was the last one', async () => {
    const { output } = applyIfcEdits(fixture(), [
      { op: 'deleteProperty', guid: SOUTH, key: 'Pset_WallCommon.FireRating' },
      { op: 'deleteProperty', guid: NORTH, key: 'Pset_WallTypeData.ThermalTransmittance' },
    ]);
    expect(findDanglingReferences(output)).toEqual([]);
    const m = open(output);
    const p = await props(m, SOUTH);
    expect(p['Pset_WallCommon.FireRating']).toBeUndefined();
    expect(p['Pset_WallCommon.IsExternal']).toBe(true);
    expect((await props(m, EAST))['Pset_WallTypeData.ThermalTransmittance']).toBeUndefined();
    api.CloseModel(m);
  });

  it('deletes an element with its openings and cleans every relationship', () => {
    const src = fixture();
    const { output, report } = applyIfcEdits(src, [{ op: 'deleteElement', guid: SOUTH }]);
    expect(report.outcomes[0].applied).toBe(true);
    expect(report.outcomes[0].message).toMatch(/2 dependent parts/);
    expect(findDanglingReferences(output)).toEqual([]);
    const text = output.toString('latin1');
    expect(text).not.toContain(SOUTH);
    expect(text).not.toContain('2SFAmcP6j7ngFXHkheLGEs'); // its opening
    expect(text).not.toContain("'0RelSouth0000000000001'"); // its only pset relationship
    const m = open(output);
    expect(expressIdOf(m, SOUTH)).toBeNull();
    expect(expressIdOf(m, NORTH)).not.toBeNull();
    api.CloseModel(m);
  });

  it('deleting a wall with a door keeps the door but drops the fill relationship', () => {
    const { output } = applyIfcEdits(fixture(), [{ op: 'deleteElement', guid: EAST }]);
    expect(findDanglingReferences(output)).toEqual([]);
    const text = output.toString('latin1');
    expect(text).toContain('0Tif_$wI1FwAwq$OJt24I8'); // door
    expect(text).not.toContain('1xo_O0WKj3CwHLOhk$E2w$'); // fills rel
    // the shared pset stays on the north wall
    expect(text).toMatch(/IFCRELDEFINESBYPROPERTIES\('0RelShared000000000001',#5,\$,\$,\(#221\),#9012\)/);
  });

  it('moves an element in metres, converting to the file unit and parent frame', () => {
    const src = fixture();
    const before = parseEntity(new StepIndex(src).text(40)!);
    const { output, report } = applyIfcEdits(src, [{ op: 'move', guid: SOUTH, dx: 0.5, dy: 0, dz: 0.25 }]);
    expect(report.outcomes[0].applied).toBe(true);
    expect(findDanglingReferences(output)).toEqual([]);
    const idx = new StepIndex(output);
    const wall = parseEntity(idx.text(40)!);
    expect(wall.attrs[5]).toEqual(before.attrs[5]); // same placement entity, re-pointed
    const lp = parseEntity(idx.text((wall.attrs[5] as any).id)!);
    const ax = parseEntity(idx.text((lp.attrs[1] as any).id)!);
    const pt = parseEntity(idx.text((ax.attrs[0] as any).id)!);
    const coords = (pt.attrs[0] as any).items.map((n: any) => Number(n.raw));
    const srcIdx = new StepIndex(src);
    const oldLp = parseEntity(srcIdx.text((before.attrs[5] as any).id)!);
    const oldAx = parseEntity(srcIdx.text((oldLp.attrs[1] as any).id)!);
    const oldPt = parseEntity(srcIdx.text((oldAx.attrs[0] as any).id)!);
    const oldCoords = (oldPt.attrs[0] as any).items.map((n: any) => Number(n.raw));
    while (oldCoords.length < 3) oldCoords.push(0);
    // IfcOpenHouse parent placements are unrotated: +500 mm X, +250 mm Z.
    expect(coords[0] - oldCoords[0]).toBeCloseTo(500);
    expect(coords[1] - oldCoords[1]).toBeCloseTo(0);
    expect(coords[2] - oldCoords[2]).toBeCloseTo(250);
  });

  it('moves a rotated child correctly in world axes', () => {
    // The door in IfcOpenHouse sits relative to a rotated opening in the east wall.
    const src = fixture();
    const { output, report } = applyIfcEdits(src, [{ op: 'move', guid: DOOR, dx: 1, dy: 0, dz: 0 }]);
    expect(report.outcomes[0].applied).toBe(true);
    // world position check with web-ifc's own placement maths
    const before = open(src);
    const after = open(output);
    const worldX = (model: number) => {
      const mesh = api.GetFlatMesh(model, expressIdOf(model, DOOR)!);
      const t = mesh.geometries.get(0).flatTransformation;
      return [t[12], t[13], t[14]];
    };
    const a = worldX(before);
    const b = worldX(after);
    // web-ifc returns metres in a Y-up frame: IFC +X stays +X.
    expect(b[0] - a[0]).toBeCloseTo(1, 3);
    expect(b[1] - a[1]).toBeCloseTo(0, 3);
    expect(b[2] - a[2]).toBeCloseTo(0, 3);
    api.CloseModel(before);
    api.CloseModel(after);
  });

  it('reassigns a type, removing empty type relationships', async () => {
    const { output, report } = applyIfcEdits(fixture(), [
      { op: 'setType', guid: NORTH, typeGuid: TYPE_B },
      { op: 'setType', guid: EAST, typeGuid: TYPE_B },
      { op: 'setType', guid: SOUTH, typeGuid: TYPE_B },
    ]);
    expect(report.outcomes.every((o) => o.applied)).toBe(true);
    expect(findDanglingReferences(output)).toEqual([]);
    const text = output.toString('latin1');
    expect(text).not.toContain("'0RelType00000000000001'");
    const m = open(output);
    expect((await props(m, NORTH))['Pset_WallTypeData.ThermalTransmittance']).toBeUndefined();
    api.CloseModel(m);
  });

  it('refuses unsafe edits with a plain reason and applies the rest', () => {
    const { report } = applyIfcEdits(fixture(), [
      { op: 'deleteElement', guid: '1YvctVUKr0kugbFTf53O9Z' },
      { op: 'setType', guid: WINDOW, typeGuid: TYPE_A },
      { op: 'setAttribute', guid: NORTH, attribute: 'Tag', value: 'W-02' },
    ]);
    expect(report.outcomes.map((o) => o.applied)).toEqual([false, false, true]);
    expect(report.outcomes[0].message).toMatch(/not in this model/);
    expect(report.outcomes[1].message).toMatch(/can't be given/);
  });

  it('handles CRLF files and appends new entities before ENDSEC', () => {
    const src = Buffer.from(fixture().toString('latin1').replace(/\n/g, '\r\n'), 'latin1');
    const { output } = applyIfcEdits(src, [{ op: 'setProperty', guid: SOUTH, pset: 'New', name: 'X', value: 1 }]);
    const text = output.toString('latin1');
    expect(text).toMatch(/IFCPROPERTYSET\('[0-9A-Za-z_$]{22}',#5,'New',\$,\(#\d+\)\);\r\n/);
    expect(text.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    expect(findDanglingReferences(output)).toEqual([]);
  });
});
