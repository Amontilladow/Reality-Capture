/**
 * Wall (double or single sided) and column formwork: concrete pressure, facing, vertical girders, walers,
 * ties or one-sided frames, and push-pull props against wind.
 */
import { continuousBeam } from './beam';
import { drawing } from './dxf';
import { windPressure } from './scaffold';
import { spanCheck } from './structural';
import type { Check, Confirmable, DocInfo, Edits, Status } from './types';
import { workbook, type Table } from './workbook';
import { checksTable } from './xlsx';

export interface Section {
  name: string;
  M: number;
  Q: number;
  EI: number;
}

/** DIN 18218:2010 consistency classes: pressure at setting time 5 h is (a v + b), or 25 + a v for F5 and above. */
export const DIN_CLASSES = {
  F1: { a: 5, b: 21, k: 0.03 }, F2: { a: 10, b: 19, k: 0.053 }, F3: { a: 14, b: 18, k: 0.077 }, F4: { a: 17, b: 17, k: 0.14 },
  F5: { a: 30 }, F6: { a: 38 }, SCC: { a: 33 },
} as const;

export interface Wall {
  name: string;
  doc?: DocInfo;
  edits?: Edits;
  kind: 'double' | 'single' | 'column';
  /** girder: plywood, vertical girders and horizontal walers. panel: a supplier panel rated for a pressure, tied at the same levels. */
  facing: 'girder' | 'panel';
  pourHeight: number;
  formHeight: number;
  /** Length of one wall pour, or the longer column side (m). */
  length: number;
  /** Shorter column side (m). */
  side: number;
  pressure: Confirmable & {
    method: 'ciria' | 'din' | 'aci' | 'given' | 'liquid'; rate: number; temperature: number; c2: number; cc: number; density: number; given: number;
    /** DIN 18218: consistency class, end of setting (h) at the reference temperature, and vibrator immersion (m, 0 if within the pressure head). */
    consistency: keyof typeof DIN_CLASSES; setting: number; refTemperature: number; warmCredit: boolean; immersion: number;
  };
  materials: Confirmable & { plywood: Section; girder: Section; waler: Section; deflRatio: number; bearing: { girderWidth: number; walerContact: number; allowable: number } };
  layout: { girderSpacing: number; walerHeights: number[]; tieSpacing: number };
  hardware: Confirmable & { tie: number; panelPressure: number; anchor: number; anchorAngle: number; frameBase: number; frameSpacing: number; slabReaction: number; prop: number; anchorsPerFrame: number; reportedAnchor: number; reportedRear: number };
  wind: Confirmable & { speed: number; forceCoeff: number; minTopLoad: number; minPressure: number; propHeight: number; propAngle: number; propSpacing: number };
}

const unconfirmed = (source: string) => ({ confirmed: false, source });

export function newWall(kind: Wall['kind'] = 'double'): Wall {
  const column = kind === 'column';
  return {
    name: column ? 'New column' : 'New wall', kind, facing: 'girder', pourHeight: 3.6, formHeight: 3.75, length: column ? 0.9 : 7.2, side: 0.5,
    pressure: { method: 'ciria', rate: column ? 3 : 1.5, temperature: 30, c2: 0.45, cc: 1.2, density: 25, given: 40, consistency: 'F3', setting: 7, refTemperature: 20, warmCredit: false, immersion: 0, ...unconfirmed('') },
    materials: {
      plywood: { name: 'Plywood 18 mm', M: 0.78, Q: 16.5, EI: 3.28 },
      girder: { name: 'Timber girder 240', M: 7, Q: 14, EI: 800 },
      waler: { name: 'Steel waler, twin U100', M: 11.5, Q: 116, EI: 865 },
      deflRatio: 270, bearing: { girderWidth: 80, walerContact: 100, allowable: 2.5 }, ...unconfirmed('Indicative values; replace with the supplier data'),
    },
    layout: { girderSpacing: column ? 0.25 : 0.3, walerHeights: column ? [0.35, 1.15, 2.05, 3] : [0.45, 1.65, 2.9], tieSpacing: 1.2 },
    hardware: { tie: 90, panelPressure: 60, anchor: 150, anchorAngle: 45, frameBase: 2.5, frameSpacing: 0.9, slabReaction: 0, prop: 15, anchorsPerFrame: 1, reportedAnchor: 0, reportedRear: 0, ...unconfirmed('Indicative ratings; replace with the supplier data') },
    wind: { speed: 25, forceCoeff: 1.3, minTopLoad: 1.5, minPressure: 0.72, propHeight: 2.7, propAngle: 60, propSpacing: 2.4, ...unconfirmed('') },
  };
}

/** ACI 347 unit weight coefficient, from the density in kg/m3. */
export function unitWeightCoefficient(density: number): number {
  const kg = (density * 1000) / 9.81;
  if (kg < 2240) return Math.max(0.5 * (1 + kg / 2320), 0.8);
  return kg <= 2400 ? 1 : kg / 2320;
}

const fluid = (c: keyof typeof DIN_CLASSES) => !('b' in DIN_CLASSES[c]);

/** Why DIN 18218 cannot be applied to this pour, or nothing. */
export function dinLimits(w: Wall): string | undefined {
  const p = w.pressure;
  if (!(p.consistency in DIN_CLASSES) || !(p.setting >= 5 && p.setting <= 20) || !(p.refTemperature >= 5 && p.refTemperature <= 35) || !(p.immersion >= 0 && p.immersion <= 12)) return 'DIN 18218 needs a consistency class, setting time 5 to 20 h, reference temperature 5 to 35 °C and immersion 0 to 12 m.';
  if (p.refTemperature - p.temperature > (fluid(p.consistency) ? 5 : 10)) return 'DIN 18218: the concrete is too far below the reference temperature; establish the setting time at a lower one.';
  if (!fluid(p.consistency) && (p.rate > 7 || w.pourHeight > 10)) return 'DIN 18218: classes F1 to F4 are limited to 7 m/h and 10 m.';
}

/** Characteristic pressure of DIN 18218:2010, placed from above, before the liquid-head limit. */
function dinPressure(w: Wall): number {
  const { consistency, rate, setting, temperature, refTemperature, warmCredit, immersion, density } = w.pressure;
  const c = DIN_CLASSES[consistency];
  let s = 'b' in c
    ? Math.max((c.a * rate + c.b) * (1 + c.k * (setting - 5)), 25)
    : Math.max(25 + c.a * rate * (setting / 5), 30);
  const cold = refTemperature - temperature;
  if (cold > 0) s *= 1 + (fluid(consistency) ? 0.05 : 0.03) * cold;
  // The reduction for warmer concrete holds only if the heat is kept in until setting, so it is opt-in.
  else if (warmCredit) s *= 1 - Math.min(0.03 * -cold, 0.3);
  s *= density / 25;
  const head = s / density;
  if (!fluid(consistency) && immersion > head) s = density * immersion;
  if (fluid(consistency) && immersion > head + 1) s = Math.max(s, density * rate * setting);
  return s;
}

/** Maximum fresh concrete pressure (kN/m2) and the depth at which it is reached. */
export function concretePressure(w: Wall): { max: number; depth: number } {
  const { method, rate, temperature, c2, density, given } = w.pressure;
  const liquid = density * w.pourHeight;
  let max = liquid;
  if (method === 'given') max = Math.min(given, liquid);
  if (method === 'din') max = Math.min(dinPressure(w), liquid);
  if (method === 'ciria') {
    // CIRIA Report 108: C1 is 1.0 for walls and 1.5 for columns.
    const c1r = (w.kind === 'column' ? 1.5 : 1) * Math.sqrt(rate);
    const K = (36 / (temperature + 16)) ** 2;
    if (c1r < w.formHeight) max = Math.min(density * (c1r + c2 * K * Math.sqrt(w.formHeight - c1r)), liquid);
  }
  if (method === 'aci') {
    // ACI 347 SI equations. A column has no plan side over 2 m; faster wall pours are taken as liquid.
    const column = w.kind === 'column' && w.length <= 2;
    const T = temperature + 17.8;
    if (column || rate <= 4.5) {
      const Cw = unitWeightCoefficient(density);
      const slow = column || (rate < 2.1 && w.pourHeight <= 4.2);
      const base = slow ? 7.2 + (785 * rate) / T : 7.2 + 1156 / T + (244 * rate) / T;
      max = Math.min(Math.max(Cw * w.pressure.cc * base, 30 * Cw), liquid);
    }
  }
  return { max, depth: max / density };
}

/** Pressure at a height above the base: liquid from the top of the pour until the maximum. */
export function pressureAt(w: Wall, height: number): number {
  return height >= w.pourHeight ? 0 : Math.min(w.pressure.density * (w.pourHeight - height), concretePressure(w).max);
}

export interface WallDesign {
  max: number;
  depth: number;
  /** Total horizontal force on one face per metre run (kN/m). */
  thrust: number;
  /** Load on each waler level per metre run (kN/m). */
  walerLoads: number[];
  tieLoad: number;
  anchorForce: number;
  rearReaction: number;
  propForce: number;
  checks: Check[];
  overall: 'FAIL' | 'REVIEW REQUIRED';
}

const confirmed = (c: Confirmable) => c.confirmed && c.source.trim().length > 0;

export function validateWall(w: Wall): string[] {
  const e: string[] = [];
  const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!within(w.pourHeight, 0.5, 12) || !within(w.formHeight, w.pourHeight, 12)) e.push('Pour height 0.5 to 12 m, and the form at least as high as the pour.');
  if (!within(w.length, 0.2, 100) || (w.kind === 'column' && !within(w.side, 0.15, w.length))) e.push('Check the wall length or column sides; the second side is the shorter one.');
  const p = w.pressure;
  if (!within(p.density, 15, 40) || !within(p.rate, 0.1, 30) || !within(p.temperature, 5, 45) || !within(p.c2, 0.3, 0.6) || !within(p.cc, 1, 1.4) || !within(p.given, 1, 200)) e.push('Check the concrete: density, rate of rise 0.1 to 30 m/h, temperature 5 to 45 °C, C2 0.3 to 0.6, Cc 1.0 to 1.4.');
  const din = p.method === 'din' ? dinLimits(w) : undefined;
  if (din) e.push(din);
  const m = w.materials;
  if ([m.plywood, m.girder, m.waler].some((s) => !(s.M > 0 && s.Q > 0 && s.EI > 0)) || !within(m.deflRatio, 100, 1000) || !(m.bearing.girderWidth > 0 && m.bearing.walerContact > 0 && m.bearing.allowable > 0)) e.push('Every section needs positive capacities and stiffness.');
  const h = w.layout.walerHeights;
  if (w.facing === 'girder' && !within(w.layout.girderSpacing, 0.1, 1)) e.push('Girders must be 0.1 to 1 m apart.');
  if ((w.facing === 'girder' || w.kind !== 'single') && (h.length < 2 || h.length > 12 || h.some((z, i) => !within(z, 0, w.formHeight) || (i > 0 && z - h[i - 1] < 0.1)))) e.push('Give 2 to 12 waler or tie levels, rising and within the form.');
  if (w.kind === 'column' && (w.length > 3 || w.layout.tieSpacing < w.length)) e.push('A column is up to 3 m wide, and its corner ties are at least as far apart as the longer side.');
  if (!within(w.layout.tieSpacing, 0.2, 3)) e.push('Tie spacing must be 0.2 to 3 m.');
  const k = w.hardware;
  if (![k.tie, k.panelPressure, k.anchor, k.prop].every((v) => v > 0) || !within(k.anchorAngle, 20, 70) || !within(k.frameBase, 0.5, 8) || !within(k.frameSpacing, 0.3, 3) || !(k.slabReaction >= 0) || !(Number.isInteger(k.anchorsPerFrame) && within(k.anchorsPerFrame, 1, 6)) || !(k.reportedAnchor >= 0) || !(k.reportedRear >= 0)) e.push('Check the tie, anchor, frame and prop ratings.');
  const v = w.wind;
  if (!within(v.speed, 0, 80) || !within(v.forceCoeff, 0.5, 2.5) || !within(v.minTopLoad, 0, 20) || !within(v.minPressure, 0, 5) || !within(v.propHeight, 0.5, w.formHeight) || !within(v.propAngle, 20, 75) || !within(v.propSpacing, 0.5, 6)) e.push('Check the wind and push-pull prop inputs.');
  return e;
}

export function designWall(w: Wall): WallDesign | { errors: string[] } {
  const errors = validateWall(w);
  if (errors.length) return { errors };
  const { max, depth } = concretePressure(w);
  const { materials: mat, layout, hardware: hw, wind } = w;
  const single = w.kind === 'single', column = w.kind === 'column';
  const checks: Check[] = [];
  const basisOk = confirmed(w.pressure);
  const add = (group: string, name: string, ratio: number | undefined, inputsOk: boolean, detail: string, status?: Status) =>
    checks.push({ group, name, ratio, detail, status: status ?? (ratio !== undefined && ratio > 1 + 1e-9 ? 'FAIL' : inputsOk && basisOk ? 'PASS' : 'REVIEW') });
  const skip = (group: string, name: string, detail: string) => checks.push({ group, name, detail, status: 'NOT CHECKED' });

  const thrust = max * (w.pourHeight - depth) + (max * depth) / 2;
  if (w.pressure.method === 'aci') add('Pressure', 'ACI 347 conditions', undefined, false, 'Valid for slump up to 175 mm and internal vibration no deeper than 1.2 m. Pumping from the base needs full liquid head plus surge.', 'REVIEW');
  if (w.pressure.method === 'din') add('Pressure', 'DIN 18218 conditions', undefined, false,
    `${w.pressure.consistency}, setting ${w.pressure.setting} h at ${w.pressure.refTemperature} °C: confirm for the delivered mix. Placed from above, tight form, internal vibration; pumping from the base needs full liquid head.${w.pressure.warmCredit ? ' The warm-concrete reduction applies only if the heat is kept in until setting.' : ''} Characteristic value, used with permissible capacities.`, 'REVIEW');
  if (['ciria', 'aci', 'din'].includes(w.pressure.method)) add('Pressure', `Pour rate not above ${w.pressure.rate} m/h at ${w.pressure.temperature} °C or warmer`, undefined, false, `Design pressure ${max.toFixed(1)} kN/m² holds only while the pour is controlled to this (about ${(w.pourHeight / w.pressure.rate).toFixed(1)} h for the lift).`, 'REVIEW');

  if (w.pressure.method === 'given') {
    // A supplier's figure is compared with CIRIA 108 for the same pour, using the rate, temperature and C2 entered.
    const ciria = concretePressure({ ...w, pressure: { ...w.pressure, method: 'ciria' } }).max;
    const din = dinLimits(w) ? undefined : concretePressure({ ...w, pressure: { ...w.pressure, method: 'din' } }).max;
    const short = Math.max(ciria, din ?? 0) > max * 1.02;
    add('Pressure', 'Given pressure against CIRIA 108 and DIN 18218', undefined, false,
      `Given ${max.toFixed(1)} kN/m²; at ${w.pressure.rate} m/h and ${w.pressure.temperature} °C, CIRIA 108 gives ${ciria.toFixed(1)} (C2 ${w.pressure.c2}) and DIN 18218 ${din === undefined ? 'does not apply' : `${din.toFixed(1)} (${w.pressure.consistency}, ${w.pressure.setting} h)`}.${short ? ' Ask for the basis of the lower figure.' : ''}`, 'REVIEW');
  }

  let walerLoads: number[] = [];
  let tieLoad = 0;
  if (w.facing === 'panel') {
    add('Facing', 'Concrete pressure within the panel rating', max / hw.panelPressure, confirmed(hw), `${max.toFixed(1)} of ${hw.panelPressure} kN/m²`);
    if (!single) {
      // Each tie level takes its share of the pressure, worked as a continuous span up the panel.
      const levels = continuousBeam(w.formHeight, layout.walerHeights, (z) => pressureAt(w, z), mat.waler.EI).reactions;
      const line = Math.max(...levels);
      tieLoad = line * (column ? w.length / 2 : layout.tieSpacing);
      add('Ties', 'Heaviest tie', tieLoad / hw.tie, confirmed(hw), `${tieLoad.toFixed(1)} of ${hw.tie} kN, ${line.toFixed(1)} kN/m at the heaviest level`);
      skip('Ties', 'Walers, and the panel spanning between ties', 'Confirm the panel rating covers this tie grid, and whether the supplier requires walers.');
    }
  } else {
    const s = layout.girderSpacing;
    const ply = spanCheck(max * 1, s, mat.plywood, 'interior', mat.deflRatio, 1000);
    add('Facing', 'Plywood between girders', ply.ratio, confirmed(mat), `span ${s} m at ${max.toFixed(1)} kN/m²: M ${ply.M.toFixed(3)} kNm/m, deflection ${ply.d.toFixed(2)} of ${ply.dLimit.toFixed(2)} mm`);

    const heights = layout.walerHeights;
    const girder = continuousBeam(w.formHeight, heights, (z) => pressureAt(w, z) * s, mat.girder.EI);
    const spans = heights.slice(1).map((z, i) => z - heights[i]);
    const dLimit = (Math.max(...spans, heights[0], w.formHeight - heights[heights.length - 1]) * 1000) / mat.deflRatio;
    add('Girders', 'Vertical girder: bending, shear, deflection', Math.max(girder.M / mat.girder.M, girder.Q / mat.girder.Q, girder.d / dLimit), confirmed(mat),
      `M ${girder.M.toFixed(2)} of ${mat.girder.M} kNm, V ${girder.Q.toFixed(1)} of ${mat.girder.Q} kN, deflection ${girder.d.toFixed(2)} of ${dLimit.toFixed(2)} mm`);
    walerLoads = girder.reactions.map((r) => r / s);
    if (girder.reactions.some((r) => r < -1e-6)) add('Girders', 'A waler level is in tension', undefined, false, 'A girder lifts off one waler: move the waler heights.', 'REVIEW');

    const line = Math.max(...walerLoads);
    const stress = (line * s * 1000) / (mat.bearing.girderWidth * mat.bearing.walerContact);
    add('Walers', 'Crushing where the girder bears on the waler', stress / mat.bearing.allowable, confirmed(mat),
      `${(line * s).toFixed(1)} kN on ${mat.bearing.girderWidth} × ${mat.bearing.walerContact} mm: ${stress.toFixed(2)} of ${mat.bearing.allowable} N/mm²`);
    const L = layout.tieSpacing;
    let M: number, d: number;
    if (column) {
      // Load over the concrete width only, waler spanning between the corner ties.
      const a = Math.min(w.length, L);
      M = ((line * a) / 2) * (L / 2 - a / 4);
      d = ((5 * line * L ** 4) / (384 * mat.waler.EI)) * 1000;
      tieLoad = (line * w.length) / 2;
    } else {
      M = (line * L * L) / 10;
      d = ((line * L ** 4) / (145 * mat.waler.EI)) * 1000;
      tieLoad = 1.1 * line * L;
    }
    const V = column ? tieLoad : 0.6 * line * L;
    add('Walers', 'Heaviest waler: bending, shear, deflection', Math.max(M / mat.waler.M, V / mat.waler.Q, d / ((L * 1000) / mat.deflRatio)), confirmed(mat),
      `${line.toFixed(1)} kN/m on ${L} m: M ${M.toFixed(2)} of ${mat.waler.M} kNm, deflection ${d.toFixed(2)} mm`);
    if (!single) add('Ties', 'Heaviest tie', tieLoad / hw.tie, confirmed(hw), `${tieLoad.toFixed(1)} of ${hw.tie} kN`);
  }

  let anchorForce = 0, rearReaction = 0, propForce = 0;
  if (single) {
    // Anchor line through the front foot at base level; the rear foot holds the overturning moment.
    const s = hw.frameSpacing;
    const flat = w.pourHeight - depth;
    const moment = s * (max * flat * (flat / 2) + ((max * depth) / 2) * (flat + depth / 3));
    const pull = (thrust * s) / Math.cos((hw.anchorAngle * Math.PI) / 180);
    anchorForce = pull / hw.anchorsPerFrame;
    rearReaction = moment / hw.frameBase;
    add('Frames', 'Anchor tie in tension', anchorForce / hw.anchor, confirmed(hw), `${anchorForce.toFixed(1)} of ${hw.anchor} kN on each of ${hw.anchorsPerFrame} per frame at ${hw.anchorAngle}°, frames at ${s} m`);
    for (const [name, ours, theirs] of [['anchor force', anchorForce, hw.reportedAnchor], ['rear foot reaction', rearReaction, hw.reportedRear]] as const) {
      if (theirs > 0) add('Frames', `Supplier's ${name} against this pressure`, undefined, false,
        `Supplier states ${theirs} kN; statics here give ${ours.toFixed(1)} kN.${ours > theirs * 1.1 ? ' Ask where the rest of the load goes, with every base reaction.' : ''}`, 'REVIEW');
    }
    add('Frames', 'Concrete pressure within the frame rating', max / hw.panelPressure, confirmed(hw), `${max.toFixed(1)} of ${hw.panelPressure} kN/m²`);
    if (hw.slabReaction > 0) add('Supports', 'Rear foot on the slab', rearReaction / hw.slabReaction, confirmed(hw), `${rearReaction.toFixed(1)} of ${hw.slabReaction} kN`);
    else skip('Supports', 'Rear foot on the slab', `Reaction ${rearReaction.toFixed(1)} kN per frame: the permanent works engineer confirms what the slab takes.`);
    const front = thrust * s * Math.tan((hw.anchorAngle * Math.PI) / 180) - rearReaction;
    add('Supports', 'Front foot and uplift', undefined, false, front >= 0 ? `Front foot bears ${front.toFixed(1)} kN.` : `Front foot lifts with ${(-front).toFixed(1)} kN: hold it down or widen the anchor angle.`, front >= 0 ? 'REVIEW' : 'FAIL');
    skip('Frames', 'Anchor embedment, concrete breakout and strength at loading', 'Design the cast-in anchor for tension, shear and edge distance.');
    skip('Frames', 'Frame members, end stop, bracing between frames and climbing lifts', 'Use the supplier design for the actual frame arrangement.');
  } else {
    // Wind on the whole face (at least 0.72 kPa) or a line load at the top, whichever overturns more; held at the prop height.
    const q = Math.max(windPressure(wind.speed) * wind.forceCoeff, wind.minPressure);
    const moment = Math.max(q * w.formHeight * (w.formHeight / 2), wind.minTopLoad * w.formHeight);
    const horizontal = (moment * (column ? w.length : wind.propSpacing)) / wind.propHeight;
    propForce = horizontal / Math.cos((wind.propAngle * Math.PI) / 180);
    add('Stability', 'Push-pull prop under wind or minimum top load', propForce / hw.prop, confirmed(wind) && confirmed(hw), `${propForce.toFixed(1)} of ${hw.prop} kN at ${wind.speed} m/s or ${wind.minTopLoad} kN/m at the top, ${column ? 'one prop each way' : `props at ${wind.propSpacing} m`}`);
    skip('Stability', 'Prop and kicker base anchors', 'Design the base fixings for the prop force, pushing and pulling.');
  }
  skip('Scope', 'Joints, tie plates, lifting points, platforms and stripping', 'Use the supplier ratings and method statement.');

  return { max, depth, thrust, walerLoads, tieLoad, anchorForce, rearReaction, propForce, checks, overall: checks.some((c) => c.status === 'FAIL') ? 'FAIL' : 'REVIEW REQUIRED' };
}

export function wallQuantities(w: Wall, d: WallDesign) {
  const boq: { item: string; size: string; quantity: number; unit: string }[] = [];
  const add = (item: string, size: string, quantity: number, unit = 'no.') => quantity > 0 && boq.push({ item, size, quantity: Math.round(quantity * 10) / 10, unit });
  const column = w.kind === 'column';
  const faceLength = column ? 2 * (w.length + w.side) : w.length * (w.kind === 'single' ? 1 : 2);
  add(w.facing === 'panel' ? 'Panel face area' : w.materials.plywood.name, 'face area', faceLength * w.formHeight, 'm²');
  if (w.facing === 'girder') {
    const perFace = (len: number) => Math.ceil(len / w.layout.girderSpacing) + 1;
    add(w.materials.girder.name, `${w.formHeight} m`, column ? 2 * (perFace(w.length) + perFace(w.side)) : (w.kind === 'single' ? 1 : 2) * perFace(w.length));
    add(w.materials.waler.name, 'run', faceLength * w.layout.walerHeights.length, 'm');
  }
  const levels = w.layout.walerHeights.length;
  if (w.kind === 'double') add('Tie rod with wing nuts', `rated ${w.hardware.tie} kN`, levels * (Math.floor(w.length / w.layout.tieSpacing) + 1));
  if (column) add('Corner tie', `rated ${w.hardware.tie} kN`, levels * 4);
  if (w.kind === 'single') {
    const frames = Math.ceil(w.length / w.hardware.frameSpacing) + 1;
    add('One-sided frame', `base ${w.hardware.frameBase} m`, frames);
    add('Anchor tie assembly', `${d.anchorForce.toFixed(0)} kN`, frames * w.hardware.anchorsPerFrame);
  } else {
    add('Push-pull prop with kicker', `rated ${w.hardware.prop} kN`, column ? 4 : Math.ceil(w.length / w.wind.propSpacing) + 1);
  }
  return boq;
}

/** Section through the form: concrete, faces, walers with their ties or frame, and the pressure diagram. */
export function wallDxf(w: Wall, d: WallDesign): string {
  const { line, poly, text, end } = drawing([['CONCRETE', 8], ['FORM', 5], ['TIE', 1], ['PRESSURE', 6], ['TEXT', 7]]);
  const t = w.kind === 'column' ? w.side : 0.3;
  poly('CONCRETE', [[0, 0], [t, 0], [t, w.pourHeight], [0, w.pourHeight]]);
  for (const x of w.kind === 'single' ? [t] : [0, t]) line('FORM', x, 0, x, w.formHeight);
  if (w.facing === 'girder' || w.kind !== 'single') for (const z of w.layout.walerHeights) line('TIE', w.kind === 'single' ? t : -0.3, z, t + 0.3, z);
  if (w.kind === 'single') poly('FORM', [[t, 0], [t + w.hardware.frameBase, 0], [t, w.formHeight]]);
  const x0 = -1.5, k = 1 / Math.max(d.max, 1);
  poly('PRESSURE', [[x0, w.pourHeight], [x0 - d.max * k, w.pourHeight - d.depth], [x0 - d.max * k, 0], [x0, 0]]);
  [`${w.name} - SECTION (metres)`, 'NOT FOR CONSTRUCTION. Draft for engineering review and approval.', `Design pressure ${d.max.toFixed(1)} kN/m2; check result: ${d.overall}`]
    .forEach((v, i) => text(x0 - 1, -0.4 - i * 0.25, 0.15, v));
  return end();
}

export function wallXlsx(w: Wall, d: WallDesign, extra: Table[] = []): Promise<ArrayBuffer> {
  return workbook(w.name, [
    ...extra,
    { name: 'BOQ', headers: ['Item', 'Size', 'Quantity', 'Unit'], widths: [32, 24, 12, 10], rows: wallQuantities(w, d).map((b) => [b.item, b.size, b.quantity, b.unit]) },
    checksTable(d.checks),
  ]);
}
