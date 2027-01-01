import { backPropChecks } from './backprop';
import { bounds, clipLine, perimeter, polygonArea } from './geometry';
import { EDGE_MARGIN, FACE_MARGIN, gridNodes, inBeam, lines, onSlab, runs, type Node, type Run } from './layout';
import { PROFILES } from './profiles';
import { derate, loads, member, spanCheck, stack, standardCapacity, type SpanResult } from './structural';
import type { Beam, Check, Confirmable, Member, Project, Status } from './types';

export interface Option {
  bearerDir: 'x' | 'y';
  joist: Member;
  bearer: Member;
  joistSpacing: number;
  /** Largest prop spacing allowed along x and along y (m). */
  maxX: number;
  maxY: number;
  score: number;
}

export interface BeamDesign {
  beam: Beam;
  length: number;
  flankSpan: number;
  crossSpacing: number;
  crossRatio: number;
  pressure: number;
  soldierSpacing: number;
  sideRatio: number;
  sideForce: number;
}

export interface Prop extends Node {
  load: number;
  extra: boolean;
}

export interface Design {
  option: Option;
  alternatives: Option[];
  loads: { self: number; formwork: number; service: number; total: number };
  plywood: SpanResult;
  joist: SpanResult;
  bearer: SpanResult;
  beams: BeamDesign[];
  props: Prop[];
  joistRuns: Run[];
  bearerRuns: Run[];
  ledgers: Run[];
  height: number;
  pieces: number[];
  jackEach: number;
  effectiveLength: number;
  capacity: number;
  maxPropLoad: number;
  area: number;
  horizontal: number;
  diagonals: number;
  checks: Check[];
  overall: 'FAIL' | 'REVIEW REQUIRED';
}

const confirmed = (c: Confirmable) => c.confirmed && c.source.trim().length > 0;

export function validate(p: Project): string[] {
  const e: string[] = [];
  const pos = (v: number) => Number.isFinite(v) && v > 0;
  if (p.slab.outline.length < 3 || polygonArea(p.slab.outline) < 1) e.push('Draw a slab outline of at least 1 m2.');
  else {
    const b = bounds(p.slab.outline);
    if (b.x1 - b.x0 > 120 || b.y1 - b.y0 > 120) e.push('The outline is over 120 m across. Check the drawing units, or design one pour area at a time.');
  }
  if (!pos(p.slab.thickness) || p.slab.thickness > 1.5) e.push('Slab thickness must be between 0 and 1.5 m.');
  if (!pos(p.soffitHeight) || p.soffitHeight > 15) e.push('Height to soffit must be between 0 and 15 m.');
  if (!pos(p.gammaConcrete)) e.push('Concrete unit weight is required.');
  if (!pos(p.lift)) e.push('Lift height is required.');
  for (const b of p.slab.beams) if (!pos(b.width) || b.width > 3 || b.depth < p.slab.thickness || b.depth > 3) e.push('Each beam needs a width up to 3 m and a depth not less than the slab.');
  const members = [...p.joists, ...p.bearers];
  if (!p.joists.length || !p.bearers.length || members.some((m) => !pos(m.M) || !pos(m.Q) || !pos(m.EI) || !pos(m.b) || !pos(m.h) || !m.stock.some(pos))) e.push('Every joist and bearer needs positive sizes, capacities and stock lengths.');
  if (!pos(p.plywood.M) || !pos(p.plywood.Q) || !pos(p.plywood.EI)) e.push('Plywood capacities are required.');
  if (!p.props.curve.length || !p.props.standards.some(pos) || !p.props.ledgers.some(pos) || !pos(p.props.jackSwl)) e.push('The prop system needs a load chart, standards, ledgers and a jack load.');
  if (!p.joistSpacings.some(pos)) e.push('Give at least one joist spacing.');
  const bp = p.backProp;
  if (bp && !(bp.swl > 0 && bp.levels.every((l) => l.capacity >= 0 && l.available >= 0 && l.available <= 100 && l.grid >= 0.3 && l.grid <= 5))) {
    e.push('Back-propping needs a prop load above 0, floor loads of 0 or more, 0 to 100 % available and grids of 0.3 to 5 m.');
  }
  return [...new Set(e)];
}

/** Load per metre on one runner beside a beam, and the worst transverse joist under it. */
function beamRunner(p: Project, b: Beam, slabW: number, bay: number, k: number) {
  const profile = PROFILES[p.profile];
  const beamW = loads(p, profile, b.depth).total;
  const gap = (FACE_MARGIN[0] + FACE_MARGIN[1]) / 2;
  return { beamW, gap, w: (slabW * (gap + bay / 2) + beamW * (b.width / 2)) * k };
}

function heightFor(p: Project, joist: Member, bearer: Member) {
  return p.soffitHeight - (p.plywood.thickness + joist.h + bearer.h) / 1000;
}

function propAt(p: Project, height: number) {
  const s = stack(height, p.props);
  if (!s) return null;
  const le = Math.max(p.lift, PROFILES[p.profile].cantileverFactor * (s.jackEach + p.props.topCup));
  return { ...s, le, capacity: standardCapacity(le, p.props) };
}

/** Cross joists and side forms of one beam, for the prop lines actually laid out. */
function beamDesign(p: Project, beam: Beam, option: Option, xs: number[], ys: number[]): BeamDesign {
  const profile = PROFILES[p.profile];
  const w = loads(p, profile, p.slab.thickness).total;
  const joist = member(option.joist, p, profile);
  const ply = derate(p.plywood, p.hotClimate, profile);
  const across = beam.axis === 'x' ? xs : ys;
  const left = Math.max(...across.filter((v) => v < beam.at - beam.width / 2), -Infinity);
  const right = Math.min(...across.filter((v) => v > beam.at + beam.width / 2), Infinity);
  const gap = FACE_MARGIN[1];
  const flankSpan = (Number.isFinite(right) ? right : beam.at + beam.width / 2 + gap) - (Number.isFinite(left) ? left : beam.at - beam.width / 2 - gap);
  const wb = loads(p, profile, beam.depth).total;
  const L = flankSpan, bw = beam.width;
  const crossRatioAt = (s: number) => {
    const ws = w * s, dq = (wb - w) * s;
    const M = (ws * L * L) / 8 + (dq * bw * (2 * L - bw)) / 8;
    const Q = (ws * L + dq * bw) / 2;
    const d = (((5 * ws * L ** 4) / 384 + (dq * bw * (8 * L ** 3 - 4 * L * bw ** 2 + bw ** 3)) / 384) / joist.EI) * 1000;
    return Math.max(M / joist.M, Q / joist.Q, d / Math.min((L * 1000) / profile.deflRatioSecondary, profile.deflMaxMm));
  };
  const spacings = [...new Set([...p.joistSpacings, 0.15, 0.1])].sort((a, b) => b - a).filter((s) => s <= option.joistSpacing);
  const crossSpacing = spacings.find((s) => crossRatioAt(s) <= 1) ?? spacings[spacings.length - 1];

  const down = Math.max(beam.depth - p.slab.thickness, 0.15);
  const pressure = p.gammaConcrete * beam.depth;
  let soldierSpacing = 0.6, sideRatio = Infinity;
  for (const s of [0.6, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15]) {
    soldierSpacing = s;
    sideRatio = Math.max(
      spanCheck(pressure, s, ply, 'interior', profile.deflRatioSecondary, profile.deflMaxMm).ratio,
      spanCheck(pressure * s, down, joist, 'simple', profile.deflRatioSecondary, profile.deflMaxMm).ratio,
    );
    if (sideRatio <= 1) break;
  }
  return { beam, length: beamLength(p, beam), flankSpan, crossSpacing, crossRatio: crossRatioAt(crossSpacing), pressure, soldierSpacing, sideRatio, sideForce: (pressure * soldierSpacing * down) / 2 };
}

/** Every combination of sizes that passes, best first: fewest props, then least timber. */
export function optimise(p: Project): Option[] {
  const profile = PROFILES[p.profile];
  const w = loads(p, profile, p.slab.thickness).total;
  const ply = derate(p.plywood, p.hotClimate, profile);
  const cont = profile.twoSpan ? 'two-span' : 'interior';
  const k = profile.twoSpan ? 1.25 : 1.1;
  const passes = (load: number, L: number, m: Member, defl: number) =>
    spanCheck(load, L, m, cont, defl, profile.deflMaxMm).ratio <= 1 && spanCheck(load, L, m, 'simple', defl, profile.deflMaxMm).ratio <= 1;
  const ledgers = [...p.props.ledgers].sort((a, b) => b - a);
  const out: Option[] = [];
  for (const s of p.joistSpacings) {
    if (spanCheck(w, s, ply, 'interior', profile.deflRatioSecondary, profile.deflMaxMm).ratio > 1) continue;
    for (const rawJ of p.joists) {
      const joist = member(rawJ, p, profile);
      const a = ledgers.find((L) => passes(w * s, L, joist, profile.deflRatioSecondary));
      if (!a) continue;
      for (const rawB of p.bearers) {
        const bearer = member(rawB, p, profile);
        const prop = propAt(p, heightFor(p, rawJ, rawB));
        if (!prop) continue;
        // Wider joist spans need closer props: try every ledger up to the joist limit.
        for (const joistSpan of ledgers.filter((L) => L <= a)) {
          const b = ledgers.find((L) => passes(w * joistSpan * k, L, bearer, profile.deflRatioMain) && w * joistSpan * L * k <= prop.capacity);
          if (!b) continue;
          for (const bearerDir of ['y', 'x'] as const) {
            let maxX = bearerDir === 'y' ? joistSpan : b;
            let maxY = bearerDir === 'y' ? b : joistSpan;
            let ok = true;
            for (const beam of p.slab.beams) {
              const runner = beamRunner(p, beam, w, joistSpan, k);
              const along = ledgers.find((L) => L <= (beam.axis === 'x' ? maxY : maxX) && passes(runner.w, L, bearer, profile.deflRatioMain) && runner.w * L <= prop.capacity);
              if (!along) ok = false;
              else if (beam.axis === 'x') maxY = along;
              else maxX = along;
            }
            if (!ok) continue;
            const candidate: Option = { bearerDir, joist: rawJ, bearer: rawB, joistSpacing: s, maxX, maxY, score: 0 };
            if (p.slab.beams.length) {
              const xs = lines(p.slab, 'x', p.props.ledgers, maxX).lines, ys = lines(p.slab, 'y', p.props.ledgers, maxY).lines;
              if (p.slab.beams.some((beam) => { const r = beamDesign(p, beam, candidate, xs, ys); return r.crossRatio > 1 || r.sideRatio > 1; })) continue;
            }
            const score = 1 / (maxX * maxY) + (8 * (rawJ.b / 1000) * (rawJ.h / 1000)) / s;
            out.push({ ...candidate, score });
          }
        }
      }
    }
  }
  out.sort((a, b) => a.score - b.score);
  const seen = new Set<string>();
  return out.filter((o) => {
    const key = `${o.bearerDir}|${o.joist.id}|${o.bearer.id}|${o.maxX}|${o.maxY}`;
    return !seen.has(key) && !!seen.add(key);
  });
}

const nearest = (props: Prop[], x: number, y: number) => {
  let best = -1, d = Infinity;
  for (let i = 0; i < props.length; i++) {
    const v = (props[i].x - x) ** 2 + (props[i].y - y) ** 2;
    if (v < d) {
      d = v;
      best = i;
    }
  }
  return best;
};

/** Slab samples on a fine grid: used for the load take-down and to find unsupported areas. */
function samples(p: Project) {
  const box = bounds(p.slab.outline);
  const step = Math.max(0.1, Math.sqrt(((box.x1 - box.x0) * (box.y1 - box.y0)) / 30000));
  const nx = Math.ceil((box.x1 - box.x0) / step), ny = Math.ceil((box.y1 - box.y0) / step);
  const dx = (box.x1 - box.x0) / nx, dy = (box.y1 - box.y0) / ny;
  const pts: Node[] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const x = box.x0 + (i + 0.5) * dx, y = box.y0 + (j + 0.5) * dy;
      if (onSlab(p.slab, x, y)) pts.push({ x, y });
    }
  return { pts, cell: dx * dy };
}

function beamLength(p: Project, b: Beam) {
  return clipLine(p.slab.outline, p.slab.openings, b.axis, b.at).reduce((s, [u, v]) => s + v - u, 0);
}

export function design(p: Project, choice = 0): Design | { errors: string[] } {
  const errors = validate(p);
  if (errors.length) return { errors };
  const options = optimise(p);
  const option = options[Math.min(choice, options.length - 1)];
  if (!option) return { errors: ['No combination of the listed sections, spacings and standards passes. Add a stronger member, closer joist spacing or shorter ledger, or check the height to soffit.'] };

  const profile = PROFILES[p.profile];
  const load = loads(p, profile, p.slab.thickness);
  const w = load.total;
  const k = profile.twoSpan ? 1.25 : 1.1;
  const cont = profile.twoSpan ? 'two-span' : 'interior';
  const joist = member(option.joist, p, profile), bearer = member(option.bearer, p, profile);
  const ply = derate(p.plywood, p.hotClimate, profile);

  const gx = lines(p.slab, 'x', p.props.ledgers, option.maxX), gy = lines(p.slab, 'y', p.props.ledgers, option.maxY);
  const props: Prop[] = gridNodes(p.slab, gx.lines, gy.lines).map((n) => ({ ...n, load: 0, extra: false }));

  // Add trimming props where openings or steps in the outline leave slab further from a prop than the grid allows.
  const { pts, cell } = samples(p);
  const maxBeam = Math.max(0, ...p.slab.beams.map((b) => b.width));
  const limX = Math.max(option.maxX / 2, FACE_MARGIN[1] + maxBeam / 2, EDGE_MARGIN[1]) + 0.1;
  const limY = Math.max(option.maxY / 2, FACE_MARGIN[1] + maxBeam / 2, EDGE_MARGIN[1]) + 0.1;
  const covered = (pt: Node) => props.some((n) => Math.abs(n.x - pt.x) <= limX && Math.abs(n.y - pt.y) <= limY);
  let unsupported = 0;
  for (const pt of pts) {
    if (covered(pt)) continue;
    if (!inBeam(p.slab, pt.x, pt.y) && props.length < 20000) props.push({ ...pt, load: 0, extra: true });
    else unsupported += cell;
  }

  const beamTotals = p.slab.beams.map((b) => loads(p, profile, b.depth).total);
  const wAt = (x: number, y: number) =>
    p.slab.beams.reduce((m, b, i) => (Math.abs((b.axis === 'x' ? x : y) - b.at) < b.width / 2 ? Math.max(m, beamTotals[i]) : m), w);
  let taken = 0;
  for (const pt of pts) {
    const i = nearest(props, pt.x, pt.y);
    const v = wAt(pt.x, pt.y) * cell;
    taken += v;
    if (i >= 0) props[i].load += v * k;
  }

  const area = polygonArea(p.slab.outline) - p.slab.openings.reduce((s, h) => s + polygonArea(h), 0);
  const independent = area * w + p.slab.beams.reduce((s, b, i) => s + (beamTotals[i] - w) * b.width * beamLength(p, b), 0);
  const height = heightFor(p, option.joist, option.bearer);
  const prop = propAt(p, height)!;
  const maxPropLoad = Math.max(0, ...props.map((n) => n.load));

  const across = option.bearerDir === 'y' ? 'x' : 'y';
  const joistDir = across; // joists run across the bearers
  const box = bounds(p.slab.outline);
  const joistPositions: number[] = [];
  const [jLo, jHi] = joistDir === 'x' ? [box.y0, box.y1] : [box.x0, box.x1];
  const nJ = Math.ceil((jHi - jLo - 0.1) / option.joistSpacing);
  for (let i = 0; i <= nJ; i++) joistPositions.push(jLo + 0.05 + ((jHi - jLo - 0.1) * i) / nJ);

  const spanAlong = option.bearerDir === 'y' ? option.maxY : option.maxX;
  const joistSpan = option.bearerDir === 'y' ? option.maxX : option.maxY;
  const worst = (a: SpanResult, b: SpanResult) => (a.ratio >= b.ratio ? a : b);
  const both = (load_: number, L: number, m: Member, defl: number) =>
    worst(spanCheck(load_, L, m, cont, defl, profile.deflMaxMm), spanCheck(load_, L, m, 'simple', defl, profile.deflMaxMm));
  const plyR = spanCheck(w, option.joistSpacing, ply, 'interior', profile.deflRatioSecondary, profile.deflMaxMm);
  const joistR = both(w * option.joistSpacing, joistSpan, joist, profile.deflRatioSecondary);
  const bearerR = both(w * joistSpan * k, spanAlong, bearer, profile.deflRatioMain);

  const beams = p.slab.beams.map((beam) => beamDesign(p, beam, option, gx.lines, gy.lines));

  const ledgerRuns: Run[] = [];
  const link = (dir: 'x' | 'y') => {
    const fixed = dir === 'x' ? 'y' : 'x';
    const rows = new Map<string, number[]>();
    for (const n of props) rows.set(n[fixed].toFixed(3), [...(rows.get(n[fixed].toFixed(3)) ?? []), n[dir]]);
    for (const [at, vs] of rows) {
      vs.sort((a, b) => a - b);
      for (let i = 1; i < vs.length; i++) {
        if (vs[i] - vs[i - 1] > Math.max(...p.props.ledgers) + 1e-6) continue;
        ledgerRuns.push({ dir, at: Number(at), from: vs[i - 1], to: vs[i] });
      }
    }
  };
  link('x');
  link('y');

  const V = taken;
  const horizontal = Math.max(profile.horizontalRatio * V, (profile.horizontalMinPerM ?? 0) * (perimeter(p.slab.outline) / 2));
  const diagonals = Math.ceil(horizontal / (p.props.couplerSwl * Math.SQRT1_2));

  const basisOk = confirmed(p.basis);
  const checks: Check[] = [];
  const add = (group: string, name: string, ratio: number | undefined, inputsOk: boolean, detail: string, status?: Status) =>
    checks.push({ group, name, ratio, detail, status: status ?? (ratio !== undefined && ratio > 1 + 1e-9 ? 'FAIL' : inputsOk && basisOk ? 'PASS' : 'REVIEW') });
  const span = (r: SpanResult) => `span ${r.span} m, w ${r.w.toFixed(2)} kN/m, M ${r.M.toFixed(2)} kNm, V ${r.Q.toFixed(2)} kN, deflection ${r.d.toFixed(2)} of ${r.dLimit.toFixed(2)} mm`;
  add('Members', 'Plywood', plyR.ratio, confirmed(p.plywood), span(plyR));
  add('Members', `Joists: ${option.joist.name} at ${option.joistSpacing} m`, joistR.ratio, confirmed(option.joist), span(joistR));
  add('Members', `Bearers: ${option.bearer.name}`, bearerR.ratio, confirmed(option.bearer), span(bearerR));
  add('Props', 'Heaviest prop against capacity', maxPropLoad / prop.capacity, confirmed(p.props),
    `${maxPropLoad.toFixed(1)} kN against ${prop.capacity.toFixed(1)} kN at effective length ${prop.le.toFixed(2)} m; jacks ${(prop.jackEach * 1000).toFixed(0)} mm each end`);
  add('Props', 'Coverage of the slab', unsupported > 0.25 ? 2 : undefined, true,
    unsupported > 0.25 ? `${unsupported.toFixed(1)} m2 is further from a prop than the grid allows` : `every part is within ${limX.toFixed(2)} x ${limY.toFixed(2)} m of a prop`,
    unsupported > 0.25 ? 'FAIL' : 'REVIEW');
  const balance = Math.abs(taken - independent) / independent;
  checks.push({ group: 'Loads', name: 'Load take-down against plan area', status: balance <= 0.03 ? 'PASS' : 'FAIL', ratio: undefined, detail: `${taken.toFixed(0)} kN sampled, ${independent.toFixed(0)} kN from areas (${(balance * 100).toFixed(1)} % apart)` });
  for (const b of beams) {
    const label = `Beam ${b.beam.axis} = ${b.beam.at} m`;
    add('Beams', `${label}: cross joists at ${b.crossSpacing} m`, b.crossRatio, confirmed(option.joist), `span ${b.flankSpan.toFixed(2)} m between runners`);
    add('Beams', `${label}: side forms, soldiers at ${b.soldierSpacing} m`, b.sideRatio, confirmed(p.plywood) && confirmed(option.joist), `pressure ${b.pressure.toFixed(1)} kPa; tie and kicker force ${b.sideForce.toFixed(2)} kN each`);
  }
  if (beams.length) add('Beams', 'Beam soffit level, packing and runner bearing', undefined, false, 'Levels between slab and beam members are not detailed.', 'REVIEW');
  if (!gx.standard || !gy.standard) add('Props', 'Standard ledger lengths', undefined, false, 'Some bays need a non-standard spacing: tube and coupler, or move the prop lines.', 'REVIEW');
  if (props.some((n) => n.extra)) add('Props', 'Trimming at openings and steps', undefined, false, `${props.filter((n) => n.extra).length} extra props placed; trimming members are not designed`, 'REVIEW');
  add('Stability', 'Diagonal bracing for the notional horizontal force', undefined, false, `H ${horizontal.toFixed(1)} kN: at least ${diagonals} diagonals in each direction per lift`, 'REVIEW');
  for (const [group, name, detail] of [
    ['Stability', 'Wind, overturning and sliding', 'Not calculated in this workspace.'],
    ['Supports', 'Supporting slab, back-propping and ground bearing', 'Punching, slab capacity and soil pressure are not checked.'],
    ['Scope', 'Side form ties and fixings; walls, columns, sloped or stepped soffits', 'Not designed.'],
  ]) {
    if (p.backProp && name.startsWith('Supporting slab')) {
      checks.push(...backPropChecks(p.backProp, load.total, p.slab, basisOk));
      if (beams.length) checks.push({ group: 'Back-propping', name: 'Extra load under drop beams', status: 'REVIEW', detail: 'Back-propping uses the slab load only. Check the strips under the beams separately.' });
      checks.push({ group, name: 'Punching, slab strength at early age and ground bearing', detail: 'The permanent works engineer confirms what each slab and the ground can take.', status: 'NOT CHECKED' });
    } else checks.push({ group, name, detail, status: 'NOT CHECKED' });
  }

  return {
    option, alternatives: options.slice(0, 5), loads: load, plywood: plyR, joist: joistR, bearer: bearerR, beams, props,
    joistRuns: runs(p.slab, joistDir, joistPositions),
    bearerRuns: runs(p.slab, option.bearerDir, option.bearerDir === 'y' ? gx.lines : gy.lines),
    ledgers: ledgerRuns, height, pieces: prop.pieces, jackEach: prop.jackEach, effectiveLength: prop.le, capacity: prop.capacity,
    maxPropLoad, area, horizontal, diagonals, checks,
    overall: checks.some((c) => c.status === 'FAIL') ? 'FAIL' : 'REVIEW REQUIRED',
  };
}
