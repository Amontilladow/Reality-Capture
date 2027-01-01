import { backProps } from './backprop';
import type { Design } from './design';
import type { Project } from './types';

export interface BoqLine {
  item: string;
  size: string;
  quantity: number;
  unit: string;
}
export interface CutLine {
  member: string;
  stock: number;
  /** Cut lengths from one stock piece (m) and how many stock pieces are cut this way. */
  cuts: number[];
  count: number;
}

/** First-fit decreasing. Pieces longer than the longest stock are jointed (laps are not added). */
export function cut(member: string, lengths: number[], stock: number[]): CutLine[] {
  const max = Math.max(...stock);
  const pieces: number[] = [];
  for (const L of lengths) {
    let left = L;
    while (left > max + 1e-9) {
      pieces.push(max);
      left -= max;
    }
    if (left > 0.05) pieces.push(Math.ceil(left * 100 - 1e-6) / 100);
  }
  pieces.sort((a, b) => b - a);
  const bars: { cuts: number[]; used: number }[] = [];
  for (const L of pieces) {
    const bar = bars.find((b) => b.used + L <= max + 1e-9);
    if (bar) {
      bar.cuts.push(L);
      bar.used += L;
    } else bars.push({ cuts: [L], used: L });
  }
  const out = new Map<string, CutLine>();
  for (const bar of bars) {
    const length = [...stock].sort((a, b) => a - b).find((s) => s >= bar.used - 1e-9)!;
    const key = `${length}|${bar.cuts.join(',')}`;
    const line = out.get(key) ?? { member, stock: length, cuts: bar.cuts, count: 0 };
    line.count += 1;
    out.set(key, line);
  }
  return [...out.values()].sort((a, b) => b.stock - a.stock || b.count - a.count);
}

export function quantities(p: Project, d: Design, waste = 0.1): { boq: BoqLine[]; cutting: CutLine[] } {
  const { option } = d;
  const joistLengths = d.joistRuns.map((r) => r.to - r.from);
  let soldiers = 0;
  let beamPly = 0;
  for (const b of d.beams) {
    const n = Math.ceil(b.length / b.crossSpacing) + 1;
    for (let i = 0; i < n; i++) joistLengths.push(b.flankSpan + 0.2);
    const down = Math.max(b.beam.depth - p.slab.thickness, 0);
    soldiers += 2 * (Math.ceil(b.length / b.soldierSpacing) + 1);
    for (let i = 0; i < 2 * (Math.ceil(b.length / b.soldierSpacing) + 1); i++) joistLengths.push(Math.max(down, 0.15) + 0.1);
    beamPly += 2 * down * b.length;
  }
  const cutting = [
    ...cut(option.joist.name, joistLengths, option.joist.stock),
    ...cut(option.bearer.name, d.bearerRuns.map((r) => r.to - r.from), option.bearer.stock),
  ];
  const props = d.props.length;
  const boq: BoqLine[] = [];
  const add = (item: string, size: string, quantity: number, unit = 'no.') => quantity > 0 && boq.push({ item, size, quantity, unit });
  for (const L of [...new Set(d.pieces)]) add('Cuplock standard', `${L.toFixed(2)} m`, props * d.pieces.filter((v) => v === L).length);
  add('Base jack', `extension ${(d.jackEach * 1000).toFixed(0)} mm`, props);
  add('U-head jack', `extension ${(d.jackEach * 1000).toFixed(0)} mm`, props);
  const levels = Math.max(2, Math.floor(d.pieces.reduce((a, b) => a + b, 0) / p.lift) + 1);
  const ledgers = new Map<string, number>();
  for (const r of d.ledgers) {
    const length = r.to - r.from;
    const std = p.props.ledgers.find((l) => Math.abs(l - length) < 0.005);
    const key = std ? `${std.toFixed(2)} m` : 'tube and couplers (non-standard bay)';
    ledgers.set(key, (ledgers.get(key) ?? 0) + levels);
  }
  for (const [size, n] of [...ledgers].sort()) add('Ledger', size, n);
  add('Diagonal brace (minimum, per direction per lift)', 'tube with swivel couplers', d.diagonals * 2 * (levels - 1));
  for (const name of [...new Set(cutting.map((c) => c.member))]) {
    for (const stock of [...new Set(cutting.filter((c) => c.member === name).map((c) => c.stock))]) {
      add(name, `${stock.toFixed(1)} m stock`, cutting.filter((c) => c.member === name && c.stock === stock).reduce((s, c) => s + c.count, 0));
    }
  }
  add('Beam side soldier positions (cut from joist stock)', 'both sides', soldiers);
  const plyArea = d.area + beamPly;
  add(p.plywood.name, `${p.plywood.size[0]} x ${p.plywood.size[1]} m, ${(waste * 100).toFixed(0)} % waste (estimate)`, Math.ceil((plyArea * (1 + waste)) / (p.plywood.size[0] * p.plywood.size[1])), 'sheets');
  if (p.backProp) {
    backProps(p.backProp, d.loads.total, p.slab).levels.forEach((l, i) => add(`Back-prop below floor ${i + 1} under the pour`, `${l.grid} × ${l.grid} m grid (estimate)`, l.props));
  }
  return { boq, cutting };
}
