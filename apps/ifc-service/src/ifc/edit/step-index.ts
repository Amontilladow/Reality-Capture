// One pass over an IFC (STEP) file held as bytes: where every entity
// instance starts and ends, its id and its type. Kept in typed arrays so a
// 100 MB file with a few million entities costs tens of MB, not hundreds,
// and entity text is only decoded when the patcher actually needs it.

const HASH = 0x23, EQ = 0x3d, QUOTE = 0x27, SEMI = 0x3b, SLASH = 0x2f, STAR = 0x2a, LPAREN = 0x28, DQUOTE = 0x22;

function isDigit(c: number) { return c >= 48 && c <= 57; }
function isWs(c: number) { return c === 32 || c === 9 || c === 10 || c === 13; }
function isNameChar(c: number) { return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || isDigit(c) || c === 95; }

export class StepIndex {
  count = 0;
  /** Byte offset of the entity's "#". */
  start: Uint32Array;
  /** Byte offset just past the entity's terminating ";". */
  end: Uint32Array;
  ids: Uint32Array;
  typeCode: Uint16Array;
  readonly typeNames: string[] = [];
  private readonly typeCodes = new Map<string, number>();
  private idToIndex: Int32Array | Map<number, number> = new Map();
  maxId = 0;
  /** Byte offset of the "ENDSEC;" that closes the DATA section. */
  dataEnd = -1;
  /** GlobalId -> entity id, only for the GUIDs asked for. */
  readonly guidToId = new Map<string, number>();

  constructor(readonly buf: Buffer, guidsOfInterest: Set<string> = new Set()) {
    let cap = Math.max(1024, Math.floor(buf.length / 60));
    this.start = new Uint32Array(cap);
    this.end = new Uint32Array(cap);
    this.ids = new Uint32Array(cap);
    this.typeCode = new Uint16Array(cap);

    const dataStart = buf.indexOf('DATA;');
    if (dataStart === -1) throw new Error('Not an IFC file: no DATA section.');
    let i = dataStart + 5;
    const n = buf.length;

    while (i < n) {
      const c = buf[i];
      if (c === HASH) {
        const entStart = i;
        i++;
        let id = 0;
        while (i < n && isDigit(buf[i])) { id = id * 10 + (buf[i] - 48); i++; }
        while (i < n && isWs(buf[i])) i++;
        if (buf[i] !== EQ) continue; // not an instance definition
        i++;
        while (i < n && isWs(buf[i])) i++;
        const typeStart = i;
        while (i < n && isNameChar(buf[i])) i++;
        const type = buf.toString('latin1', typeStart, i).toUpperCase();
        // Optional GlobalId capture: first attribute is a 22-char string.
        let p = i;
        while (p < n && isWs(buf[p])) p++;
        if (buf[p] === LPAREN) {
          p++;
          while (p < n && isWs(buf[p])) p++;
          if (guidsOfInterest.size > 0 && buf[p] === QUOTE && buf[p + 23] === QUOTE) {
            const guid = buf.toString('latin1', p + 1, p + 23);
            if (guidsOfInterest.has(guid)) this.guidToId.set(guid, id);
          }
        }
        // Find the terminating ";" outside strings/comments.
        while (i < n) {
          const d = buf[i];
          if (d === QUOTE) {
            i++;
            for (;;) {
              const q = buf.indexOf(QUOTE, i);
              if (q === -1) { i = n; break; }
              if (buf[q + 1] === QUOTE) { i = q + 2; continue; }
              i = q + 1;
              break;
            }
            continue;
          }
          if (d === DQUOTE) { const q = buf.indexOf(DQUOTE, i + 1); i = q === -1 ? n : q + 1; continue; }
          if (d === SLASH && buf[i + 1] === STAR) { const q = buf.indexOf('*/', i + 2); i = q === -1 ? n : q + 2; continue; }
          if (d === SEMI) { i++; break; }
          i++;
        }
        if (this.count === cap) {
          cap *= 2;
          this.start = grow(this.start, cap);
          this.end = grow(this.end, cap);
          this.ids = grow(this.ids, cap);
          this.typeCode = grow16(this.typeCode, cap);
        }
        let code = this.typeCodes.get(type);
        if (code === undefined) { code = this.typeNames.length; this.typeNames.push(type); this.typeCodes.set(type, code); }
        this.start[this.count] = entStart;
        this.end[this.count] = i;
        this.ids[this.count] = id;
        this.typeCode[this.count] = code;
        this.count++;
        if (id > this.maxId) this.maxId = id;
        continue;
      }
      if (c === SLASH && buf[i + 1] === STAR) { const q = buf.indexOf('*/', i + 2); i = q === -1 ? n : q + 2; continue; }
      if (c === 0x45 /* E */ && buf.toString('latin1', i, i + 7) === 'ENDSEC;') { this.dataEnd = i; break; }
      i++;
    }
    if (this.dataEnd === -1) throw new Error('Not a complete IFC file: the DATA section has no ENDSEC.');

    // Dense lookup when ids are reasonably compact; otherwise a Map.
    if (this.maxId <= Math.max(this.count * 4, 1_000_000) && this.maxId < 60_000_000) {
      const arr = new Int32Array(this.maxId + 1).fill(-1);
      for (let k = 0; k < this.count; k++) arr[this.ids[k]] = k;
      this.idToIndex = arr;
    } else {
      const map = new Map<number, number>();
      for (let k = 0; k < this.count; k++) map.set(this.ids[k], k);
      this.idToIndex = map;
    }
  }

  indexOf(id: number): number {
    if (this.idToIndex instanceof Map) return this.idToIndex.get(id) ?? -1;
    return id < this.idToIndex.length ? this.idToIndex[id] : -1;
  }

  has(id: number) { return this.indexOf(id) !== -1; }

  typeOf(id: number): string | null {
    const k = this.indexOf(id);
    return k === -1 ? null : this.typeNames[this.typeCode[k]];
  }

  text(id: number): string | null {
    const k = this.indexOf(id);
    return k === -1 ? null : this.buf.toString('latin1', this.start[k], this.end[k]);
  }

  /**
   * Calls `visit(entityIndex, refId)` for every "#n" reference inside every
   * entity's attribute list (strings and comments skipped). Byte-level, so
   * a full pass over a 100 MB file takes well under a second.
   */
  forEachReference(visit: (entityIndex: number, refId: number) => void, filter?: (entityIndex: number) => boolean) {
    const buf = this.buf;
    for (let k = 0; k < this.count; k++) {
      if (filter && !filter(k)) continue;
      let i = this.start[k] + 1;
      const e = this.end[k];
      // skip own "#id="
      while (i < e && buf[i] !== EQ) i++;
      while (i < e) {
        const c = buf[i];
        if (c === QUOTE) {
          i++;
          for (;;) {
            const q = buf.indexOf(QUOTE, i);
            if (q === -1 || q >= e) { i = e; break; }
            if (buf[q + 1] === QUOTE) { i = q + 2; continue; }
            i = q + 1;
            break;
          }
          continue;
        }
        if (c === HASH) {
          i++;
          let id = 0;
          let any = false;
          while (i < e && isDigit(buf[i])) { id = id * 10 + (buf[i] - 48); i++; any = true; }
          if (any) visit(k, id);
          continue;
        }
        i++;
      }
    }
  }
}

function grow(a: Uint32Array, cap: number) { const b = new Uint32Array(cap); b.set(a); return b; }
function grow16(a: Uint16Array, cap: number) { const b = new Uint16Array(cap); b.set(a); return b; }

/**
 * Checks a finished file for references to entity ids it doesn't define.
 * Returns up to `limit` dangling ids (empty when the file is consistent).
 */
export function findDanglingReferences(buf: Buffer, limit = 20): Array<{ fromId: number; missingId: number }> {
  const idx = new StepIndex(buf);
  const out: Array<{ fromId: number; missingId: number }> = [];
  idx.forEachReference((k, refId) => {
    if (out.length < limit && !idx.has(refId)) out.push({ fromId: idx.ids[k], missingId: refId });
  });
  return out;
}
