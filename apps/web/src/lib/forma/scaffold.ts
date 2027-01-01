/**
 * Independent tied access scaffold (cuplock), permissible stress, one facade run.
 * Loads are per standard of an intermediate frame: half the width, one bay long.
 */
import { drawing } from './dxf';
import { CUPLOCK } from './presets';
import { spanCheck, standardCapacity } from './structural';
import type { Check, Confirmable, PropSystem, Status, DocInfo, Edits } from './types';
import { workbook, type Table } from './workbook';
import { checksTable } from './xlsx';

export interface Scaffold {
  name: string;
  doc?: DocInfo;
  edits?: Edits;
  height: number;
  length: number;
  width: number;
  bay: number;
  lift: number;
  platforms: number;
  /** Spaces between transoms in one bay: 1 is a transom at each frame only. */
  transomSpaces: number;
  loading: Confirmable & {
    /** Notional horizontal load as a share of the vertical load. */
    notional: number;
    imposed: number;
    fullPlatforms: number;
    halfPlatforms: number;
    windSpeed: number;
    erectionWind: number;
    forceCoeff: number;
    /** Share of the face the wind acts on: 1 when sheeted. */
    solidity: number;
    deflRatio: number;
  };
  components: Confirmable & {
    system: PropSystem;
    standardWeight: number;
    tubeWeight: number;
    braceEvery: number;
  };
  board: Confirmable & { width: number; self: number; M: number; Q: number; EI: number };
  ties: Confirmable & { horizontal: number; vertical: number; couplers: number; anchors: number; anchorAllowable: number; firstTieHeight: number };
  ground: Confirmable & { soleArea: number; bearing: number };
}

const unconfirmed = (source: string) => ({ confirmed: false, source });

export function newScaffold(): Scaffold {
  return {
    name: 'New scaffold', height: 12, length: 30, width: 1.2, bay: 1.8, lift: 2, platforms: 4, transomSpaces: 2,
    loading: { imposed: 1.5, fullPlatforms: 1, halfPlatforms: 1, windSpeed: 38, erectionWind: 20, forceCoeff: 1.2, solidity: 0.35, deflRatio: 100, notional: 0.025, ...unconfirmed('') },
    components: { system: CUPLOCK, standardWeight: 0.055, tubeWeight: 0.045, braceEvery: 4, ...unconfirmed('Indicative chart and weights; replace with the supplier data') },
    board: { width: 0.225, self: 0.25, M: 0.475, Q: 3.8, EI: 9, ...unconfirmed('Indicative 38 mm board; confirm grade and supplier data') },
    ties: { horizontal: 3.6, vertical: 4, couplers: 2, anchors: 2, anchorAllowable: 0, firstTieHeight: 2, ...unconfirmed('') },
    ground: { soleArea: 0.11, bearing: 0, ...unconfirmed('') },
  };
}

export interface ScaffoldDesign {
  bays: number;
  lifts: number;
  /** Heights of the boarded platforms and of the tie levels (m). */
  platformLevels: number[];
  tieLevels: number[];
  tieColumns: number[];
  braced: number[];
  legDead: number;
  legLive: number;
  legLoad: number;
  capacity: number;
  windPressure: number;
  tieForce: number;
  checks: Check[];
  overall: 'FAIL' | 'REVIEW REQUIRED';
}

const confirmed = (c: Confirmable) => c.confirmed && c.source.trim().length > 0;
/** Velocity pressure (kPa) of a wind speed (m/s). */
export const windPressure = (v: number) => (0.613 * v * v) / 1000;

export function validateScaffold(s: Scaffold): string[] {
  const e: string[] = [];
  const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!within(s.height, 1, 60)) e.push('Height must be 1 to 60 m.');
  if (!within(s.length, 0.5, 300)) e.push('Length must be 0.5 to 300 m.');
  if (!within(s.width, 0.5, 2.5) || !within(s.bay, 0.5, 3) || !within(s.lift, 0.5, 2.5)) e.push('Width 0.5 to 2.5 m, bay 0.5 to 3 m and lift 0.5 to 2.5 m.');
  const l = s.loading;
  if (!Number.isInteger(s.platforms) || !within(s.platforms, 1, Math.ceil(s.height / s.lift))) e.push('Boarded platforms must be a whole number, not more than the number of lifts.');
  if (!within(l.fullPlatforms, 1, 40) || !within(l.halfPlatforms, 0, 40) || l.fullPlatforms + l.halfPlatforms > s.platforms) e.push('Loaded platforms: at least one fully loaded, and not more than are boarded.');
  if (!Number.isInteger(s.transomSpaces) || !within(s.transomSpaces, 1, 6)) e.push('Transom spaces per bay must be 1 to 6.');
  if (!within(l.imposed, 0.5, 10) || !within(l.windSpeed, 0, 80) || !within(l.erectionWind, 0, 80) || !within(l.forceCoeff, 0.1, 2.5) || !within(l.solidity, 0.05, 1) || !within(l.deflRatio, 50, 500) || !within(l.notional, 0, 0.1)) e.push('Check the loading values: imposed load, wind speeds, force coefficient, solidity and deflection limit.');
  if (!within(s.components.braceEvery, 1, 20) || !within(s.components.standardWeight, 0.01, 1) || !within(s.components.tubeWeight, 0.01, 1)) e.push('Check the component weights and bracing interval.');
  if (![s.board.width, s.board.M, s.board.Q, s.board.EI].every((v) => v > 0) || !(s.board.self >= 0)) e.push('Board sizes and capacities are required.');
  const t = s.ties;
  if (!within(t.horizontal, 0.5, 12) || !within(t.vertical, 0.5, 12) || !within(t.couplers, 1, 4) || !within(t.anchors, 1, 8) || !(t.anchorAllowable >= 0) || !within(t.firstTieHeight, 0.5, 12)) e.push('Check the tie spacing, couplers, anchors and first tie height.');
  if (!(s.ground.soleArea > 0) || !(s.ground.bearing >= 0)) e.push('Sole board area is required.');
  return e;
}

export function designScaffold(s: Scaffold): ScaffoldDesign | { errors: string[] } {
  const errors = validateScaffold(s);
  if (errors.length) return { errors };
  const { loading: l, components: c, board, ties, ground, width, bay, lift, height } = s;
  const bays = Math.ceil(s.length / bay - 1e-9);
  const lifts = Math.ceil(height / lift - 1e-9);
  const platformLevels = Array.from({ length: s.platforms }, (_, i) => Math.min(height, lift * (lifts - s.platforms + i + 1)));
  const tieLevels: number[] = [];
  for (let z = ties.vertical; z <= height + 1e-9; z += ties.vertical) tieLevels.push(z);
  const run = bays * bay;
  const tieColumns: number[] = [];
  for (let x = 0; x < run - 1e-9; x += ties.horizontal) tieColumns.push(x);
  tieColumns.push(run);
  const braced = Array.from({ length: bays }, (_, i) => i).filter((i) => i % c.braceEvery === 0);

  // Dead and imposed load on one standard.
  const tube = c.tubeWeight;
  const diagonal = Math.hypot(bay, lift);
  const steel = c.standardWeight * height
    + (lifts + 1) * (bay + width / 2) * tube
    + s.platforms * (2 * bay + (s.transomSpaces - 1) * (width / 2)) * tube
    + (lifts * diagonal * tube) / c.braceEvery;
  const boards = s.platforms * board.self * bay * (width / 2);
  const legDead = steel * 1.1 + boards;
  const legLive = l.imposed * bay * (width / 2) * (l.fullPlatforms + 0.5 * l.halfPlatforms);

  const p = windPressure(l.windSpeed) * l.forceCoeff * l.solidity;
  // Longitudinal force at the base of one braced bay, and the standard's share of the brace.
  const endWind = (p * width * height) / braced.length;
  const notionalLong = l.notional * 2 * (legDead + legLive) * Math.min(c.braceEvery, bays);
  const braceH = Math.max(endWind, notionalLong);
  const braceForce = (braceH * diagonal) / bay;
  const legLoad = legDead + legLive + (braceH * lift) / bay;
  const capacity = standardCapacity(lift, c.system);

  const checks: Check[] = [];
  const basisOk = confirmed(l);
  const add = (group: string, name: string, ratio: number | undefined, inputsOk: boolean, detail: string, status?: Status) =>
    checks.push({ group, name, ratio, detail, status: status ?? (ratio !== undefined && ratio > 1 + 1e-9 ? 'FAIL' : inputsOk && basisOk ? 'PASS' : 'REVIEW') });
  const skip = (group: string, name: string, detail: string) => checks.push({ group, name, detail, status: 'NOT CHECKED' });

  // Boards span between transoms; transoms span the width.
  const spacing = bay / s.transomSpaces;
  const q = l.imposed + board.self;
  const boardR = spanCheck(q * board.width, spacing, board, 'simple', l.deflRatio, 1000);
  add('Platform', 'Boards between transoms', boardR.ratio, confirmed(board), `span ${spacing.toFixed(2)} m, M ${boardR.M.toFixed(3)} of ${board.M} kNm, deflection ${boardR.d.toFixed(1)} of ${boardR.dLimit.toFixed(1)} mm`);

  const { od, t, fy } = c.system.tube;
  const di = od - 2 * t;
  const I = (Math.PI / 64) * (od ** 4 - di ** 4);
  const section = { M: (0.6 * fy * ((2 * I) / od)) / 1e6, Q: (0.4 * fy * (Math.PI / 8) * (od ** 2 - di ** 2)) / 1e3, EI: (205000 * I) / 1e9 };
  const transomR = spanCheck(q * spacing + tube, width, section, 'simple', l.deflRatio, 1000);
  add('Platform', 'Transom tube', transomR.ratio, confirmed(c), `span ${width} m, M ${transomR.M.toFixed(3)} of ${section.M.toFixed(3)} kNm, deflection ${transomR.d.toFixed(1)} of ${transomR.dLimit.toFixed(1)} mm`);

  // Ledger: equal point loads from the transoms inside the bay, plus its own weight.
  const n = s.transomSpaces;
  const point = q * spacing * (width / 2) + tube * (width / 2);
  const ledgerM = ((point * bay) / 8) * (n % 2 === 0 ? n : (n * n - 1) / n) + (tube * bay * bay) / 8;
  add('Platform', 'Ledger tube in bending', ledgerM / section.M, confirmed(c), `span ${bay} m, M ${ledgerM.toFixed(3)} of ${section.M.toFixed(3)} kNm (${(n - 1)} transom loads in the span)`);

  add('Frame', 'Standard against capacity', capacity > 0 ? legLoad / capacity : undefined, confirmed(c),
    capacity > 0 ? `${legLoad.toFixed(1)} kN (dead ${legDead.toFixed(1)}, imposed ${legLive.toFixed(1)}, brace ${((braceH * lift) / bay).toFixed(1)}) of ${capacity.toFixed(1)} kN at ${lift} m lift` : `the load chart stops below a ${lift} m lift`,
    capacity > 0 ? undefined : 'FAIL');
  add('Frame', `Diagonal braces, one bay in ${c.braceEvery}`, braceForce / c.system.couplerSwl, confirmed(c), `brace force ${braceForce.toFixed(2)} kN of ${c.system.couplerSwl} kN coupler slip`);

  const loaded = l.fullPlatforms + l.halfPlatforms;
  if (loaded < s.platforms) checks.push({ group: 'Use', name: 'Limit on loaded platforms', status: 'REVIEW', detail: `${s.platforms} platforms are boarded but only ${l.fullPlatforms} at full load and ${l.halfPlatforms} at half load are designed for. Control this on site (tag and inspect).` });

  // Ties carry the larger of wind and a notional share of the vertical load.
  const area = ties.horizontal * ties.vertical;
  const notionalTie = (l.notional * 2 * (legDead + legLive) * (ties.horizontal / bay)) / Math.max(tieLevels.length, 1);
  const tieForce = Math.max(p * area, notionalTie);
  if (!tieLevels.length) add('Ties', 'Tie levels', undefined, false, `No tie level fits in ${height} m at ${ties.vertical} m spacing.`, 'FAIL');
  else {
    add('Ties', 'Tie couplers in slip', tieForce / (ties.couplers * c.system.couplerSwl), confirmed(ties) && confirmed(c), `${tieForce.toFixed(2)} kN per tie (${area.toFixed(1)} m² of face) against ${ties.couplers} x ${c.system.couplerSwl} kN`);
    if (ties.anchorAllowable > 0) add('Ties', 'Anchors', tieForce / (ties.anchors * ties.anchorAllowable), confirmed(ties), `${tieForce.toFixed(2)} kN against ${ties.anchors} x ${ties.anchorAllowable} kN allowable. Proof-test on site; check spacing and edge distance.`);
    else skip('Ties', 'Anchors', "Enter the anchor maker's allowable load for this base material (it must cover pull-out).");
    const above = height - tieLevels[tieLevels.length - 1];
    if (above > lift + 1e-9) add('Ties', 'Height above the top tie', undefined, false, `${above.toFixed(2)} m stands above the top tie. Add a tie level or justify the cantilever.`, 'REVIEW');
    const fits = (a: number, b: number) => Math.abs(a / b - Math.round(a / b)) < 1e-6;
    if (!fits(ties.horizontal, bay) || !fits(ties.vertical, lift)) add('Ties', 'Tie points at nodes', undefined, false, 'Tie spacing is not a multiple of the bay and lift, so some ties miss a node.', 'REVIEW');
  }

  // Before the first tie the bare scaffold must stand on its own weight.
  const h = Math.min(ties.firstTieHeight, height);
  const overturn = windPressure(l.erectionWind) * l.forceCoeff * l.solidity * bay * h * (h / 2);
  const restore = 2 * legDead * (h / height) * (width / 2);
  add('Stability', `Standing on its own to ${h} m during erection`, (1.5 * overturn) / restore, confirmed(c), `1.5 x ${overturn.toFixed(2)} kNm overturning against ${restore.toFixed(2)} kNm; above this, tie or buttress as erection proceeds`);

  if (ground.bearing > 0) add('Base', 'Bearing under the sole board', legLoad / ground.soleArea / ground.bearing, confirmed(ground), `${(legLoad / ground.soleArea).toFixed(0)} kPa on ${ground.soleArea} m² against ${ground.bearing} kPa`);
  else skip('Base', 'Bearing under the sole board', 'Enter the allowable bearing pressure of the ground or slab.');
  skip('Scope', 'Cup joints, concentrated loads on boards, guard-rails', 'Use the supplier ratings.');
  skip('Scope', 'Supporting structure, brackets, beams, loading bays, hoists and netting fixings', 'Not designed.');

  return {
    bays, lifts, platformLevels, tieLevels, tieColumns, braced, legDead, legLive, legLoad, capacity, windPressure: p, tieForce, checks,
    overall: checks.some((k) => k.status === 'FAIL') ? 'FAIL' : 'REVIEW REQUIRED',
  };
}

export function scaffoldQuantities(s: Scaffold, d: ScaffoldDesign) {
  const frames = d.bays + 1;
  const sizes = [...s.components.system.standards].sort((a, b) => b - a);
  const pieces: number[] = [];
  let left = s.height;
  while (left > 1e-9) {
    const size = [...sizes].reverse().find((v) => v >= left - 1e-9) ?? sizes[0];
    pieces.push(size);
    left -= size;
  }
  const boq: { item: string; size: string; quantity: number; unit: string }[] = [];
  const add = (item: string, size: string, quantity: number, unit = 'no.') => quantity > 0 && boq.push({ item, size, quantity, unit });
  for (const size of new Set(pieces)) add('Standard', `${size} m`, 2 * frames * pieces.filter((v) => v === size).length);
  add('Base jack and base plate', 'to suit', 2 * frames);
  add('Sole board', `${s.ground.soleArea} m² each`, 2 * frames);
  add('Ledger', `${s.bay} m`, 2 * d.bays * (d.lifts + 1));
  add('Guard-rail (ledger)', `${s.bay} m, two rails`, 2 * d.bays * s.platforms);
  add('Transom', `${s.width} m`, frames * (d.lifts + 1) + d.bays * (s.transomSpaces - 1) * s.platforms);
  add('Diagonal brace', `${Math.hypot(s.bay, s.lift).toFixed(2)} m with swivel couplers`, d.braced.length * d.lifts);
  add('Scaffold board', `${s.board.width * 1000} mm wide`, Math.ceil(s.width / s.board.width - 1e-9) * s.platforms * d.bays * s.bay, 'm run');
  add('Toe board', 'one face', d.bays * s.bay * s.platforms, 'm run');
  const ties = d.tieLevels.length * d.tieColumns.length;
  add('Tie tube with couplers', `${s.ties.couplers} coupler(s) each`, ties);
  add('Anchor', 'to tie design', ties * s.ties.anchors);
  return boq;
}

export function scaffoldDxf(s: Scaffold, d: ScaffoldDesign): string {
  const { line, circle, text, end } = drawing([['STANDARD', 7], ['LEDGER', 9], ['PLATFORM', 2], ['BRACE', 3], ['TIE', 1], ['TEXT', 7]]);
  const run = d.bays * s.bay;
  for (let i = 0; i <= d.bays; i++) line('STANDARD', i * s.bay, 0, i * s.bay, s.height);
  for (let i = 0; i <= d.lifts; i++) line('LEDGER', 0, Math.min(i * s.lift, s.height), run, Math.min(i * s.lift, s.height));
  for (const z of d.platformLevels) line('PLATFORM', 0, z + 0.05, run, z + 0.05);
  for (const b of d.braced) for (let i = 0; i < d.lifts; i++) line('BRACE', (b + (i % 2)) * s.bay, i * s.lift, (b + 1 - (i % 2)) * s.bay, Math.min((i + 1) * s.lift, s.height));
  for (const z of d.tieLevels) for (const x of d.tieColumns) circle('TIE', x, z, 0.12);
  [`${s.name} - ACCESS SCAFFOLD ELEVATION (metres)`, 'NOT FOR CONSTRUCTION. Draft for engineering review and approval.', `${d.bays} bays of ${s.bay} m, width ${s.width} m, lift ${s.lift} m; ties ${s.ties.horizontal} x ${s.ties.vertical} m; check result: ${d.overall}`]
    .forEach((v, i) => text(0, -0.6 - i * 0.4, 0.25, v));
  return end();
}

export function scaffoldXlsx(s: Scaffold, d: ScaffoldDesign, extra: Table[] = []): Promise<ArrayBuffer> {
  return workbook(s.name, [
    ...extra,
    { name: 'BOQ', headers: ['Item', 'Size', 'Quantity', 'Unit'], widths: [32, 36, 12, 10], rows: scaffoldQuantities(s, d).map((b) => [b.item, b.size, b.quantity, b.unit]) },
    checksTable(d.checks),
  ]);
}
