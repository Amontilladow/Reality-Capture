/**
 * Values FORMA takes from a standard or a design basis, as opposed to what the user enters. Each is shown locked;
 * an engineer may edit one, and the change is recorded with their name and listed in the calculation report.
 */
import { PROFILES } from './profiles';
import { newProject } from './presets';
import { newScaffold, type Scaffold } from './scaffold';
import { newWall, type Wall } from './wall';
import type { Edits, Project } from './types';

export interface Std {
  /** Path of the value in the saved data. */
  key: string;
  label: string;
  source: string;
  value: number;
  standard: number;
}

const read = (data: unknown, key: string) => key.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], data) as number | undefined;

function write<T>(data: T, [head, ...rest]: string[], value: number): T {
  const d = (data ?? {}) as Record<string, unknown>;
  return { ...d, [head]: rest.length ? write(d[head], rest, value) : value } as T;
}

function list(data: unknown, base: unknown, rows: [key: string, label: string, source: string][]): Std[] {
  return rows.map(([key, label, source]) => ({ key, label, source, value: read(data, key)!, standard: read(base, key)! }));
}

export function wallStandards(w: Wall): Std[] {
  return list(w, newWall(w.kind), [
    ['pressure.density', 'Concrete density (kN/m³)', 'CIRIA 108, DIN 18218'],
    ['pressure.c2', 'Mix coefficient C2', 'CIRIA 108'],
    ['pressure.cc', 'Chemistry coefficient Cc', 'ACI 347'],
    ['materials.deflRatio', 'Deflection limit, span /', 'Common practice'],
    ['wind.forceCoeff', 'Wind force coefficient', 'FORMA default'],
    ['wind.minTopLoad', 'Minimum load at top (kN/m)', 'ACI 347'],
    ['wind.minPressure', 'Minimum wind pressure (kPa)', 'ACI 347'],
  ]);
}

export function scaffoldStandards(s: Scaffold): Std[] {
  return list(s, newScaffold(), [
    ['loading.forceCoeff', 'Wind force coefficient', 'FORMA default'],
    ['loading.deflRatio', 'Deflection limit, span /', 'BS EN 12811'],
    ['loading.notional', 'Notional horizontal load (share of vertical)', 'BS 5975'],
  ]);
}

const PROFILE_ROWS = [
  ['constructionLoad', 'Construction load (kN/m²)'],
  ['formworkSelf', 'Formwork self weight (kN/m²)'],
  ['horizontalRatio', 'Horizontal load (share of vertical)'],
  ['deflRatioSecondary', 'Deflection, plywood and joists, span /'],
  ['deflRatioMain', 'Deflection, bearers, span /'],
  ['deflMaxMm', 'Largest deflection (mm)'],
  ['cantileverFactor', 'Free head length factor'],
] as const;

export function slabStandards(p: Project): Std[] {
  const base = PROFILES[p.profile];
  return [
    { key: 'gammaConcrete', label: 'Concrete (kN/m³)', source: 'Design basis profile', value: p.gammaConcrete, standard: newProject().gammaConcrete },
    ...PROFILE_ROWS.map(([k, label]) => ({ key: `profileEdits.${k}`, label, source: 'Design basis profile', value: p.profileEdits?.[k] ?? base[k], standard: base[k] })),
  ];
}

/** Applies an edit, records who made it, and asks for the affected figures to be confirmed again. */
export function applyStandard<T extends { edits?: Edits }>(data: T, std: Std, value: number, by: string, at = new Date().toISOString()): T {
  const next = write(data, std.key.split('.'), value) as T & Record<string, unknown>;
  const edits = { ...data.edits };
  if (value === std.standard) delete edits[std.key];
  else edits[std.key] = { by, at };
  const block = std.key === 'gammaConcrete' || std.key.startsWith('profileEdits.') ? 'basis' : std.key.split('.')[0];
  const held = next[block] as { confirmed?: boolean } | undefined;
  return { ...next, edits, [block]: held && { ...held, confirmed: false } };
}
