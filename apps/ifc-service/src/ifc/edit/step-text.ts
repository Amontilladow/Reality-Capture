// Minimal ISO 10303-21 (STEP physical file) helpers for editing IFC text in
// place. Only what the IFC edit patcher needs: parse ONE entity instance's
// attribute list into nodes that remember their exact source text, and
// serialise it back. Unchanged nodes are written back from their raw text,
// so an edited line differs from the original only where the edit is.

export type StepNode =
  | { kind: 'ref'; id: number; raw: string }
  | { kind: 'string'; raw: string }
  | { kind: 'number'; raw: string }
  | { kind: 'enum'; raw: string }
  | { kind: 'binary'; raw: string }
  | { kind: 'null'; raw: string }
  | { kind: 'derived'; raw: string }
  | { kind: 'list'; items: StepNode[]; raw?: string }
  | { kind: 'typed'; name: string; args: StepNode[]; raw?: string };

export interface StepEntity {
  id: number;
  type: string; // upper-case, e.g. IFCWALL
  attrs: StepNode[];
}

class Cursor {
  pos = 0;
  constructor(readonly s: string) {}
  skipWs() {
    const s = this.s;
    for (;;) {
      const c = s.charCodeAt(this.pos);
      if (c === 32 || c === 9 || c === 10 || c === 13) { this.pos++; continue; }
      if (c === 47 && s.charCodeAt(this.pos + 1) === 42) { // /* comment */
        const end = s.indexOf('*/', this.pos + 2);
        this.pos = end === -1 ? s.length : end + 2;
        continue;
      }
      return;
    }
  }
  peek() { return this.s[this.pos]; }
}

function parseNode(c: Cursor): StepNode {
  c.skipWs();
  const s = c.s;
  const start = c.pos;
  const ch = s[c.pos];
  if (ch === '#') {
    c.pos++;
    while (c.pos < s.length && s.charCodeAt(c.pos) >= 48 && s.charCodeAt(c.pos) <= 57) c.pos++;
    const raw = s.slice(start, c.pos);
    return { kind: 'ref', id: Number(raw.slice(1)), raw };
  }
  if (ch === "'") {
    c.pos++;
    for (;;) {
      const q = s.indexOf("'", c.pos);
      if (q === -1) throw new Error('Unterminated string in STEP entity');
      if (s[q + 1] === "'") { c.pos = q + 2; continue; }
      c.pos = q + 1;
      break;
    }
    return { kind: 'string', raw: s.slice(start, c.pos) };
  }
  if (ch === '"') {
    const q = s.indexOf('"', c.pos + 1);
    c.pos = q === -1 ? s.length : q + 1;
    return { kind: 'binary', raw: s.slice(start, c.pos) };
  }
  if (ch === '$') { c.pos++; return { kind: 'null', raw: '$' }; }
  if (ch === '*') { c.pos++; return { kind: 'derived', raw: '*' }; }
  if (ch === '.') {
    const q = s.indexOf('.', c.pos + 1);
    c.pos = q === -1 ? s.length : q + 1;
    return { kind: 'enum', raw: s.slice(start, c.pos) };
  }
  if (ch === '(') {
    c.pos++;
    const items = parseList(c);
    return { kind: 'list', items, raw: s.slice(start, c.pos) };
  }
  if (ch === '-' || ch === '+' || (ch >= '0' && ch <= '9')) {
    c.pos++;
    while (c.pos < s.length && /[0-9.eE+-]/.test(s[c.pos])) c.pos++;
    return { kind: 'number', raw: s.slice(start, c.pos) };
  }
  if (/[A-Za-z]/.test(ch)) {
    while (c.pos < s.length && /[A-Za-z0-9_]/.test(s[c.pos])) c.pos++;
    const name = s.slice(start, c.pos).toUpperCase();
    c.skipWs();
    if (s[c.pos] !== '(') throw new Error(`Expected "(" after typed value ${name}`);
    c.pos++;
    const args = parseList(c);
    return { kind: 'typed', name, args, raw: s.slice(start, c.pos) };
  }
  throw new Error(`Unexpected character "${ch}" in STEP entity at ${c.pos}`);
}

// Parses items up to and including the closing ")".
function parseList(c: Cursor): StepNode[] {
  const items: StepNode[] = [];
  c.skipWs();
  if (c.peek() === ')') { c.pos++; return items; }
  for (;;) {
    items.push(parseNode(c));
    c.skipWs();
    const ch = c.peek();
    if (ch === ',') { c.pos++; continue; }
    if (ch === ')') { c.pos++; return items; }
    throw new Error(`Expected "," or ")" in STEP list at ${c.pos}`);
  }
}

/** Parses `#12=IFCWALL(...);` (whitespace/comments tolerated). */
export function parseEntity(text: string): StepEntity {
  const c = new Cursor(text);
  c.skipWs();
  if (c.peek() !== '#') throw new Error('Entity must start with "#"');
  c.pos++;
  const idStart = c.pos;
  while (c.pos < text.length && text.charCodeAt(c.pos) >= 48 && text.charCodeAt(c.pos) <= 57) c.pos++;
  const id = Number(text.slice(idStart, c.pos));
  c.skipWs();
  if (c.peek() !== '=') throw new Error('Expected "=" after entity id');
  c.pos++;
  c.skipWs();
  const typeStart = c.pos;
  while (c.pos < text.length && /[A-Za-z0-9_]/.test(text[c.pos])) c.pos++;
  const type = text.slice(typeStart, c.pos).toUpperCase();
  c.skipWs();
  if (c.peek() !== '(') throw new Error(`Expected "(" after entity type ${type}`);
  c.pos++;
  const attrs = parseList(c);
  return { id, type, attrs };
}

export function serializeNode(n: StepNode): string {
  switch (n.kind) {
    case 'list': return n.raw ?? `(${n.items.map(serializeNode).join(',')})`;
    case 'typed': return n.raw ?? `${n.name}(${n.args.map(serializeNode).join(',')})`;
    default: return n.raw;
  }
}

export function serializeEntity(e: StepEntity): string {
  return `#${e.id}=${e.type}(${e.attrs.map(serializeNode).join(',')});`;
}

// ── Node builders ───────────────────────────────────────────────────────────
export const ref = (id: number): StepNode => ({ kind: 'ref', id, raw: `#${id}` });
export const NULL: StepNode = { kind: 'null', raw: '$' };
export const list = (items: StepNode[]): StepNode => ({ kind: 'list', items });
export const str = (value: string): StepNode => ({ kind: 'string', raw: encodeStepString(value) });
export const real = (value: number): StepNode => ({ kind: 'number', raw: formatReal(value) });
export const int = (value: number): StepNode => ({ kind: 'number', raw: String(Math.trunc(value)) });
export const enumv = (value: string): StepNode => ({ kind: 'enum', raw: `.${value}.` });
export const typed = (name: string, arg: StepNode): StepNode => ({ kind: 'typed', name, args: [arg] });

/** STEP REAL: always has a decimal point; exponent written with E. */
export function formatReal(value: number): string {
  if (!Number.isFinite(value)) throw new Error('Number must be finite');
  const v = Number.parseFloat(value.toPrecision(15));
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return `${v}.`;
  const s = v.toString();
  if (s.includes('e')) {
    const [mantissa, exp] = s.split('e');
    const m = mantissa.includes('.') ? mantissa : `${mantissa}.`;
    const e = exp.startsWith('-') ? `-${exp.slice(1).padStart(2, '0')}` : exp.replace('+', '').padStart(2, '0');
    return `${m}E${e}`;
  }
  return s;
}

export function refsIn(n: StepNode, out: number[] = []): number[] {
  if (n.kind === 'ref') out.push(n.id);
  else if (n.kind === 'list') for (const i of n.items) refsIn(i, out);
  else if (n.kind === 'typed') for (const i of n.args) refsIn(i, out);
  return out;
}

export function entityRefs(e: StepEntity): number[] {
  const out: number[] = [];
  for (const a of e.attrs) refsIn(a, out);
  return out;
}

// ── String encoding (ISO 10303-21 edition 2/3) ──────────────────────────────

/** Encodes a JS string as a quoted STEP string literal (ASCII only output). */
export function encodeStepString(value: string): string {
  let out = "'";
  let pendingX2 = '';
  const flushX2 = () => {
    if (pendingX2) { out += `\\X2\\${pendingX2}\\X0\\`; pendingX2 = ''; }
  };
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp <= 0x7e) {
      flushX2();
      if (ch === "'") out += "''";
      else if (ch === '\\') out += '\\\\';
      else out += ch;
    } else if (cp <= 0xffff) {
      pendingX2 += cp.toString(16).toUpperCase().padStart(4, '0');
    } else {
      flushX2();
      out += `\\X4\\${cp.toString(16).toUpperCase().padStart(8, '0')}\\X0\\`;
    }
  }
  flushX2();
  return `${out}'`;
}

/**
 * Decodes a raw STEP string literal (with or without the surrounding
 * quotes) to a JS string. Raw bytes >= 0x80 (files written as UTF-8
 * instead of the standard escapes, which some exporters do) are read as
 * UTF-8, matching what web-ifc stored in the database.
 */
export function decodeStepString(raw: string): string {
  let s = raw;
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) s = s.slice(1, -1);
  s = s.replace(/''/g, "'");
  if (/[\x80-\xff]/.test(s)) {
    try { s = Buffer.from(s, 'latin1').toString('utf8'); } catch { /* keep */ }
  }
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== '\\') { out += ch; continue; }
    const rest = s.slice(i);
    if (rest.startsWith('\\\\')) { out += '\\'; i += 1; continue; }
    let m = /^\\X2\\((?:[0-9A-Fa-f]{4})*)\\X0\\/.exec(rest);
    if (m) {
      for (let j = 0; j < m[1].length; j += 4) out += String.fromCharCode(parseInt(m[1].slice(j, j + 4), 16));
      i += m[0].length - 1;
      continue;
    }
    m = /^\\X4\\((?:[0-9A-Fa-f]{8})*)\\X0\\/.exec(rest);
    if (m) {
      for (let j = 0; j < m[1].length; j += 8) out += String.fromCodePoint(parseInt(m[1].slice(j, j + 8), 16));
      i += m[0].length - 1;
      continue;
    }
    m = /^\\X\\([0-9A-Fa-f]{2})/.exec(rest);
    if (m) { out += String.fromCharCode(parseInt(m[1], 16)); i += m[0].length - 1; continue; }
    m = /^\\S\\(.)/.exec(rest);
    if (m) { out += String.fromCharCode(m[1].charCodeAt(0) + 128); i += m[0].length - 1; continue; }
    m = /^\\P[A-I]\\/.exec(rest);
    if (m) { i += m[0].length - 1; continue; }
    out += ch;
  }
  return out;
}

export function nodeString(n: StepNode | undefined): string | null {
  if (!n) return null;
  if (n.kind === 'string') return decodeStepString(n.raw);
  if (n.kind === 'typed' && n.args[0]?.kind === 'string') return decodeStepString(n.args[0].raw);
  return null;
}

export function nodeNumber(n: StepNode | undefined): number | null {
  if (!n) return null;
  if (n.kind === 'number') return Number(n.raw);
  if (n.kind === 'typed' && n.args[0]?.kind === 'number') return Number(n.args[0].raw);
  return null;
}

// ── IFC GlobalId ────────────────────────────────────────────────────────────
const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** A new IFC GlobalId: 128 random bits in IFC's 22-character base-64 form. */
export function newIfcGuid(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // RFC 4122 version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  let num = 0n;
  for (const b of bytes) num = (num << 8n) | BigInt(b);
  let out = '';
  for (let i = 0; i < 22; i++) {
    out = GUID_CHARS[Number(num & 63n)] + out;
    num >>= 6n;
  }
  return out;
}

export const IFC_GUID_PATTERN = /^[0-9A-Za-z_$]{22}$/;
