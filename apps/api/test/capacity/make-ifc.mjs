// Writes a synthetic IFC4 model of about the requested size, for capacity tests.
//   node make-ifc.mjs <targetMB> <out.ifc> [parametric|mesh]
// parametric: many small extruded walls, each with a property set (heavy on element count and database rows).
// mesh: fewer elements with dense triangulated geometry (heavy on geometry memory). Real models sit between.
import { openSync, writeSync, closeSync } from 'node:fs';

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
let guidCounter = 0;
const guid = () => { let n = ++guidCounter, s = ''; for (let i = 0; i < 21; i++) { s = B64[n % 64] + s; n = Math.floor(n / 64); } return '0' + s; };

export function makeIfc(targetBytes, out, kind = 'parametric') {
  const fd = openSync(out, 'w');
  let buf = '', written = 0, id = 100;
  const flush = () => { written += writeSync(fd, buf); buf = ''; };
  const add = (body) => { buf += `#${++id}=${body};\n`; if (buf.length > 1 << 20) flush(); return id; };
  buf += `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');\nFILE_NAME('capacity.ifc','2027-01-01T00:00:00',(''),(''),'','','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n`;
  const mm = add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)');
  const units = add(`IFCUNITASSIGNMENT((#${mm}))`);
  const origin = add('IFCCARTESIANPOINT((0.,0.,0.))');
  const axis = add(`IFCAXIS2PLACEMENT3D(#${origin},$,$)`);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${axis},$)`);
  const up = add('IFCDIRECTION((0.,0.,1.))');
  const project = add(`IFCPROJECT('${guid()}',$,'Capacity',$,$,$,$,(#${ctx}),#${units})`);
  const sitePl = add(`IFCLOCALPLACEMENT($,#${axis})`);
  const site = add(`IFCSITE('${guid()}',$,'Site',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const building = add(`IFCBUILDING('${guid()}',$,'Block A',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$)`);
  const storey = add(`IFCBUILDINGSTOREY('${guid()}',$,'Level 01',$,$,#${sitePl},$,$,.ELEMENT.,0.)`);
  add(`IFCRELAGGREGATES('${guid()}',$,$,$,#${project},(#${site}))`);
  add(`IFCRELAGGREGATES('${guid()}',$,$,$,#${site},(#${building}))`);
  add(`IFCRELAGGREGATES('${guid()}',$,$,$,#${building},(#${storey}))`);
  const elements = [];
  let i = 0;
  while (written + buf.length < targetBytes) {
    const x = (i % 100) * 5000, y = Math.floor(i / 100) * 1000;
    const p = add(`IFCCARTESIANPOINT((${x}.,${y}.,0.))`);
    const a = add(`IFCAXIS2PLACEMENT3D(#${p},$,$)`);
    const place = add(`IFCLOCALPLACEMENT(#${sitePl},#${a})`);
    let item, repType;
    if (kind === 'mesh') {
      // A 40 x 40 vertex curved panel: 1,600 points, 3,042 triangles.
      const n = 40, pts = [], tris = [];
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) pts.push(`(${(c * 100).toFixed(3)},${(Math.sin((c + i) / 5) * 200).toFixed(3)},${(r * 75).toFixed(3)})`);
      for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const v = r * n + c + 1; tris.push(`(${v},${v + 1},${v + n})`, `(${v + 1},${v + n + 1},${v + n})`); }
      const list = add(`IFCCARTESIANPOINTLIST3D((${pts.join(',')}))`);
      item = add(`IFCTRIANGULATEDFACESET(#${list},$,.F.,(${tris.join(',')}),$)`);
      repType = 'Tessellation';
    } else {
      const c2 = add('IFCCARTESIANPOINT((0.,0.))');
      const a2 = add(`IFCAXIS2PLACEMENT2D(#${c2},$)`);
      const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${a2},${3000 + (i % 97) * 10}.,200.)`);
      item = add(`IFCEXTRUDEDAREASOLID(#${prof},#${axis},#${up},${2800 + (i % 13) * 10}.)`);
      repType = 'SweptSolid';
    }
    const rep = add(`IFCSHAPEREPRESENTATION(#${ctx},'Body','${repType}',(#${item}))`);
    const shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${rep}))`);
    const wall = add(`IFCWALL('${guid()}',$,'Wall W-${i}',$,$,#${place},#${shape},'T-${i}',.STANDARD.)`);
    elements.push(wall);
    const props = [];
    for (const [k, v] of [['Reference', 'W200'], ['FireRating', '2hr'], ['LoadBearing', 'Yes'], ['Zone', `Z-${i % 20}`], ['Remarks', 'Synthetic capacity element']]) props.push(add(`IFCPROPERTYSINGLEVALUE('${k}',$,IFCLABEL('${v}'),$)`));
    const pset = add(`IFCPROPERTYSET('${guid()}',$,'Pset_WallCommon',$,(${props.map((n) => '#' + n).join(',')}))`);
    add(`IFCRELDEFINESBYPROPERTIES('${guid()}',$,$,$,(#${wall}),#${pset})`);
    i++;
  }
  add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',$,$,$,(${elements.map((n) => '#' + n).join(',')}),#${storey})`);
  buf += 'ENDSEC;\nEND-ISO-10303-21;\n';
  flush();
  closeSync(fd);
  return { elements: elements.length, bytes: written };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  console.log(makeIfc(Number(process.argv[2]) * 1024 * 1024, process.argv[3], process.argv[4]));
}
