// dxf-viewer draws every entity in the ENTITIES section, model space and paper
// space alike. AutoCAD shows one space at a time, and many real drawings hold
// the same sheet in both (e.g. a title block in Model and in a layout), which
// then renders twice, offset. This keeps model space only, unless model space
// is empty, in which case the drawing is returned unchanged (paper space only).
// Paper-space entities carry group code 67 with value 1.

const FOLLOWERS = new Set(['VERTEX', 'ATTRIB', 'SEQEND']);

export function keepModelSpaceOnly(dxf: string): string {
  const lines = dxf.split(/\r?\n/);
  let i = 0;
  // Find "0 SECTION / 2 ENTITIES".
  for (; i + 3 < lines.length; i += 2) {
    if (lines[i].trim() === '0' && lines[i + 1].trim() === 'SECTION' && lines[i + 2].trim() === '2' && lines[i + 3].trim() === 'ENTITIES') break;
  }
  if (i + 3 >= lines.length) return dxf;
  const start = i + 4;
  let end = start;
  for (; end + 1 < lines.length; end += 2) if (lines[end].trim() === '0' && lines[end + 1].trim() === 'ENDSEC') break;
  if (end + 1 >= lines.length) return dxf;

  // Split the section into entities: each starts at a "0" code.
  type Ent = { type: string; pairs: string[]; paper: boolean };
  const ents: Ent[] = [];
  for (let j = start; j + 1 < end; j += 2) {
    const code = lines[j].trim();
    const value = lines[j + 1];
    if (code === '0') ents.push({ type: value.trim(), pairs: [], paper: false });
    const cur = ents[ents.length - 1];
    if (!cur) return dxf; // malformed: leave untouched
    cur.pairs.push(lines[j], value);
    if (code === '67' && value.trim() === '1') cur.paper = true;
  }

  const hasModel = ents.some((e) => !e.paper && !FOLLOWERS.has(e.type));
  const hasPaper = ents.some((e) => e.paper);
  if (!hasModel || !hasPaper) return dxf;

  const kept: string[] = [];
  let dropFollowers = false;
  for (const e of ents) {
    if (FOLLOWERS.has(e.type)) {
      if (!dropFollowers && !e.paper) kept.push(...e.pairs);
      if (e.type === 'SEQEND') dropFollowers = false;
      continue;
    }
    dropFollowers = e.paper;
    if (!e.paper) kept.push(...e.pairs);
  }
  return [...lines.slice(0, start), ...kept, ...lines.slice(end)].join('\n');
}
