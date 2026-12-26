// Applies an edit set to an IFC file as a text-level patch.
//
// Why a patch and not "open with a library, change, save": every library
// save (web-ifc SaveModel, IfcOpenShell write) re-serialises the WHOLE file,
// which re-formats numbers, can drop entities it doesn't model and needs the
// full model in memory (several times the file size). Here, every entity the
// edit set doesn't touch is copied byte-for-byte from the original file, new
// entities are appended at the end of the DATA section, and the result is
// checked for dangling references before anyone sees it.
//
// Patterns follow how desktop IFC editors (Bonsai/IfcOpenShell) treat edits:
//   - A property set shared with other elements is never changed in place
//     for a single element: it is copied for that element first
//     ("copy on write"), so an edit never leaks to elements that weren't
//     selected.
//   - A property that lives on the element's TYPE is edited on the type,
//     which by definition changes every element of that type; the outcome
//     message says so.
//   - Deleting an element also removes its openings and aggregated parts,
//     and removes it from every relationship; relationships left with no
//     members are removed. Geometry/placement entities it used are left in
//     place (valid, unreferenced) rather than risk deleting shared ones.
//   - Moving changes the element's own placement; anything placed relative
//     to it (openings, hosted parts) moves with it, as in IFC itself.

import { randomBytes } from 'crypto';
import type { IfcEditOperation, IfcEditOutcome, IfcEditReport } from '@engineeringos/types';
import { StepIndex } from './step-index';
import {
  type StepEntity, type StepNode,
  parseEntity, serializeEntity, entityRefs, ref, NULL, list, str, real, int, enumv, typed,
  nodeString, nodeNumber, decodeStepString, newIfcGuid, IFC_GUID_PATTERN,
} from './step-text';
import { Logger } from '@nestjs/common';
import { IFC_EDIT_NOT_APPLIED } from '@engineeringos/types';

const logger = new Logger('IfcPatcher');

const SPATIAL_OR_PROJECT = new Set([
  'IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE',
  'IFCSPATIALZONE', 'IFCEXTERNALSPATIALELEMENT', 'IFCFACILITY', 'IFCFACILITYPART',
  'IFCBRIDGE', 'IFCROAD', 'IFCRAILWAY', 'IFCMARINEFACILITY', 'IFCBRIDGEPART',
]);

const ATTR_INDEX: Record<string, number> = { Name: 2, Description: 3, ObjectType: 4, Tag: 7 };

export interface PatchResult {
  /**
   * The edited file as an ordered list of pieces: views into the source
   * buffer for everything unchanged, plus the rewritten and new entities.
   * Uploading the pieces as a stream avoids a second full copy of a large
   * file in memory.
   */
  parts: Buffer[];
  size: number;
  report: IfcEditReport;
  /** The whole edited file as one Buffer (copies; for tests and small files). */
  readonly output: Buffer;
}

interface Pset {
  id: number;
  name: string;
  /** 'instance' = related to the element by IfcRelDefinesByProperties; 'type' = on its type object. */
  origin: 'instance' | 'type';
  /** The IfcRelDefinesByProperties linking it to the element (instance psets only). */
  relId?: number;
  typeId?: number;
}

class SkipError extends Error {}

export function applyIfcEdits(source: Buffer, edits: IfcEditOperation[]): PatchResult {
  const started = Date.now();
  return new IfcPatcher(source, edits).run(started);
}

class IfcPatcher {
  private readonly idx: StepIndex;
  /** Entities whose text changed (or were created): id -> entity. */
  private readonly changed = new Map<number, StepEntity>();
  private readonly created = new Set<number>();
  private readonly deleted = new Set<number>();
  /** Reverse references, kept only for ids we care about. */
  private readonly referencers = new Map<number, Set<number>>();
  private nextId: number;
  private lengthUnitMetres: number | null | undefined;

  constructor(private readonly source: Buffer, private readonly edits: IfcEditOperation[]) {
    const guids = new Set<string>();
    for (const e of edits) {
      if (IFC_GUID_PATTERN.test(e.guid)) guids.add(e.guid);
      if (e.op === 'setType' && IFC_GUID_PATTERN.test(e.typeGuid)) guids.add(e.typeGuid);
    }
    this.idx = new StepIndex(source, guids);
    this.nextId = this.idx.maxId + 1;
    this.buildReferenceIndex();
  }

  run(started: number): PatchResult {
    const outcomes: IfcEditOutcome[] = [];
    this.edits.forEach((edit, index) => {
      const snapshot = this.snapshot();
      try {
        const message = this.apply(edit);
        outcomes.push({ index, op: edit.op, guid: edit.guid, applied: true, message });
      } catch (err) {
        this.restore(snapshot);
        if (!(err instanceof SkipError)) logger.warn(`Edit ${index} (${edit.op}, ${edit.guid}) failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
        const message = err instanceof SkipError ? err.message : IFC_EDIT_NOT_APPLIED;
        outcomes.push({ index, op: edit.op, guid: edit.guid, applied: false, message });
      }
    });

    const parts = this.write();
    const size = parts.reduce((n, p) => n + p.length, 0);
    const dangling = this.danglingReferences();
    if (dangling.length > 0) {
      const list = dangling.slice(0, 5).map((d) => `#${d.fromId} -> #${d.missingId}`).join(', ');
      throw new Error(`The edited file failed its consistency check (references to removed entities: ${list}). Nothing was saved.`);
    }

    const removed = [...this.deleted].filter((id) => !this.created.has(id)).length;
    const changedExisting = [...this.changed.keys()].filter((id) => !this.created.has(id) && !this.deleted.has(id)).length;
    const applied = outcomes.filter((o) => o.applied).length;
    let joined: Buffer | null = null;
    return {
      parts,
      size,
      get output() { joined ??= Buffer.concat(parts, size); return joined; },
      report: {
        applied,
        skipped: outcomes.length - applied,
        outcomes,
        sourceSizeBytes: this.source.length,
        outputSizeBytes: size,
        entitiesChanged: changedExisting,
        entitiesAdded: [...this.created].filter((id) => !this.deleted.has(id)).length,
        entitiesRemoved: removed,
        durationMs: Date.now() - started,
      },
    };
  }

  // ── State snapshot so a failed op never leaves half its changes behind ──
  private snapshot() {
    return {
      changed: new Map(this.changed),
      created: new Set(this.created),
      deleted: new Set(this.deleted),
      referencers: new Map([...this.referencers].map(([k, v]) => [k, new Set(v)])),
      nextId: this.nextId,
    };
  }

  private restore(s: ReturnType<IfcPatcher['snapshot']>) {
    this.changed.clear(); s.changed.forEach((v, k) => this.changed.set(k, v));
    this.created.clear(); s.created.forEach((v) => this.created.add(v));
    this.deleted.clear(); s.deleted.forEach((v) => this.deleted.add(v));
    this.referencers.clear(); s.referencers.forEach((v, k) => this.referencers.set(k, v));
    this.nextId = s.nextId;
  }

  // ── Entity access (current state) ───────────────────────────────────────
  private get(id: number): StepEntity | null {
    if (this.deleted.has(id)) return null;
    const c = this.changed.get(id);
    if (c) return c;
    const text = this.idx.text(id);
    return text ? parseEntity(text) : null;
  }

  private typeOf(id: number): string | null {
    if (this.deleted.has(id)) return null;
    return this.changed.get(id)?.type ?? this.idx.typeOf(id);
  }

  private mustGet(id: number, what: string): StepEntity {
    const e = this.get(id);
    if (!e) throw new SkipError(`${what} #${id} is missing from the file.`);
    return e;
  }

  private put(e: StepEntity) {
    const before = this.get(e.id);
    if (before) this.untrack(before);
    this.changed.set(e.id, e);
    this.track(e);
  }

  private create(type: string, attrs: StepNode[]): number {
    const id = this.nextId++;
    const e: StepEntity = { id, type, attrs };
    this.created.add(id);
    this.referencers.set(id, new Set());
    this.changed.set(id, e);
    this.track(e);
    return id;
  }

  private remove(id: number) {
    const e = this.get(id);
    if (!e) return;
    this.untrack(e);
    this.deleted.add(id);
    this.changed.delete(id);
  }

  private track(e: StepEntity) {
    for (const r of entityRefs(e)) this.referencers.get(r)?.add(e.id);
  }

  private untrack(e: StepEntity) {
    for (const r of entityRefs(e)) this.referencers.get(r)?.delete(e.id);
  }

  private referencersOf(id: number): number[] {
    const set = this.referencers.get(id);
    if (!set) throw new Error(`internal: references to #${id} were not indexed`);
    return [...set].filter((r) => !this.deleted.has(r));
  }

  // ── Reverse reference index for exactly the ids the edits can reach ─────
  private buildReferenceIndex() {
    const roots = new Set<number>();
    for (const id of this.idx.guidToId.values()) roots.add(id);
    let frontier = [...roots];
    const scanned = new Set<number>();
    for (let round = 0; round < 8 && frontier.length > 0; round++) {
      const wanted = new Set(frontier.filter((id) => !scanned.has(id)));
      if (wanted.size === 0) break;
      for (const id of wanted) { scanned.add(id); this.referencers.set(id, new Set()); }
      this.idx.forEachReference((k, refId) => {
        if (wanted.has(refId)) this.referencers.get(refId)!.add(this.idx.ids[k]);
      });
      // Expand: things an edit on these ids may need to rewrite.
      const next: number[] = [];
      for (const id of wanted) {
        const self = this.safeParse(id);
        if (self && (self.type.endsWith('TYPE') || self.type.endsWith('STYLE'))) {
          // a type object's property sets
          const hps = self.attrs[5];
          if (hps?.kind === 'list') for (const n of hps.items) if (n.kind === 'ref') next.push(n.id);
        }
        if (self && roots.has(id)) {
          const placement = self.attrs[5];
          if (placement?.kind === 'ref') next.push(placement.id);
        }
        for (const r of this.referencers.get(id)!) {
          const rel = this.safeParse(r);
          if (!rel) continue;
          const relatingIs = (i: number) => rel.attrs[i]?.kind === 'ref' && (rel.attrs[i] as { id: number }).id === id;
          switch (rel.type) {
            case 'IFCRELDEFINESBYPROPERTIES':
            case 'IFCRELDEFINESBYTYPE': {
              const target = rel.attrs[5];
              if (target?.kind === 'ref') next.push(target.id);
              break;
            }
            case 'IFCRELVOIDSELEMENT':
              if (relatingIs(4) && rel.attrs[5]?.kind === 'ref') next.push((rel.attrs[5] as { id: number }).id);
              break;
            case 'IFCRELAGGREGATES':
            case 'IFCRELNESTS':
              if (relatingIs(4) && rel.attrs[5]?.kind === 'list') for (const n of (rel.attrs[5] as { items: StepNode[] }).items) if (n.kind === 'ref') next.push(n.id);
              break;
            default:
          }
        }
      }
      frontier = next;
    }
  }

  private safeParse(id: number): StepEntity | null {
    try {
      const t = this.idx.text(id);
      return t ? parseEntity(t) : null;
    } catch {
      return null;
    }
  }

  // ── Dispatcher ──────────────────────────────────────────────────────────
  private apply(edit: IfcEditOperation): string {
    const elId = this.resolveGuid(edit.guid);
    switch (edit.op) {
      case 'setAttribute': return this.setAttribute(elId, edit.attribute, edit.value);
      case 'setProperty': return this.setProperty(elId, edit);
      case 'deleteProperty': return this.deleteProperty(elId, edit);
      case 'deleteElement': return this.deleteElement(elId);
      case 'move': return this.move(elId, edit.dx, edit.dy, edit.dz);
      case 'setType': return this.setType(elId, edit.typeGuid);
      default: throw new SkipError('Unknown edit type.');
    }
  }

  private resolveGuid(guid: string): number {
    const id = this.idx.guidToId.get(guid);
    if (id === undefined) throw new SkipError(`Element ${guid} is not in this model file.`);
    if (this.deleted.has(id)) throw new SkipError(`Element ${guid} was deleted earlier in this edit set.`);
    return id;
  }

  // ── Attributes ──────────────────────────────────────────────────────────
  private setAttribute(elId: number, attribute: string, value: string | null): string {
    const el = this.mustGet(elId, 'Element');
    const at = ATTR_INDEX[attribute];
    if (at === undefined) throw new SkipError(`"${attribute}" can't be edited.`);
    if (el.attrs.length <= at) throw new SkipError(`${pretty(el.type)} has no ${attribute}.`);
    if (attribute === 'Tag' && SPATIAL_OR_PROJECT.has(el.type)) throw new SkipError(`${pretty(el.type)} has no Tag.`);
    const next = cloneEntity(el);
    next.attrs[at] = value === null || value === '' ? NULL : str(value);
    this.put(next);
    return value ? `${attribute} set to "${value}".` : `${attribute} cleared.`;
  }

  // ── Properties ──────────────────────────────────────────────────────────
  private psetsOf(elId: number): Pset[] {
    const out: Pset[] = [];
    for (const r of this.referencersOf(elId)) {
      const rel = this.get(r);
      if (!rel || rel.type !== 'IFCRELDEFINESBYPROPERTIES') continue;
      if (!listHas(rel.attrs[4], elId)) continue;
      const target = rel.attrs[5];
      if (target?.kind !== 'ref') continue;
      const p = this.get(target.id);
      if (p?.type === 'IFCPROPERTYSET') out.push({ id: p.id, name: nodeString(p.attrs[2]) ?? '', origin: 'instance', relId: rel.id });
    }
    for (const typeId of this.typesOf(elId)) {
      const t = this.get(typeId);
      const hps = t?.attrs[5];
      if (hps?.kind !== 'list') continue;
      for (const n of hps.items) {
        if (n.kind !== 'ref') continue;
        const p = this.get(n.id);
        if (p?.type === 'IFCPROPERTYSET') out.push({ id: p.id, name: nodeString(p.attrs[2]) ?? '', origin: 'type', typeId });
      }
    }
    return out;
  }

  private typesOf(elId: number): number[] {
    const out: number[] = [];
    for (const r of this.referencersOf(elId)) {
      const rel = this.get(r);
      if (rel?.type === 'IFCRELDEFINESBYTYPE' && listHas(rel.attrs[4], elId) && rel.attrs[5]?.kind === 'ref') out.push((rel.attrs[5] as { id: number }).id);
    }
    return out;
  }

  /** Finds the property behind a flattened "Pset.Prop" key, or explicit pset + name. */
  private findProperty(elId: number, key?: string, psetName?: string, propName?: string): { pset: Pset; propId: number; prop: StepEntity } | null {
    const psets = this.psetsOf(elId);
    const candidates: Array<[string, string]> = [];
    if (psetName !== undefined && propName !== undefined) candidates.push([psetName, propName]);
    if (key) {
      for (let i = key.indexOf('.'); i !== -1; i = key.indexOf('.', i + 1)) candidates.push([key.slice(0, i), key.slice(i + 1)]);
    }
    for (const origin of ['instance', 'type'] as const) {
      for (const [ps, pn] of candidates) {
        for (const pset of psets.filter((p) => p.origin === origin && p.name === ps)) {
          const e = this.get(pset.id)!;
          const hp = e.attrs[4];
          if (hp?.kind !== 'list') continue;
          for (const n of hp.items) {
            if (n.kind !== 'ref') continue;
            const prop = this.get(n.id);
            if (prop && nodeString(prop.attrs[0]) === pn) return { pset, propId: n.id, prop };
          }
        }
      }
    }
    return null;
  }

  /**
   * Returns a property set that belongs to this element alone, copying a
   * shared one first. Type property sets are returned as-is (editing a type
   * is meant to change every element of that type).
   */
  private ownPset(elId: number, pset: Pset): number {
    if (pset.origin === 'type') return pset.id;
    const holders = this.referencersOf(pset.id);
    const rel = this.get(pset.relId!)!;
    const relMembers = (rel.attrs[4] as { items?: StepNode[] }).items?.length ?? 0;
    const exclusive = holders.length === 1 && holders[0] === rel.id && relMembers === 1;
    if (exclusive) return pset.id;

    const original = this.get(pset.id)!;
    const copy = cloneEntity(original);
    copy.attrs[0] = str(newIfcGuid(randomBytes));
    const copyId = this.create(original.type, copy.attrs);
    this.create('IFCRELDEFINESBYPROPERTIES', [
      str(newIfcGuid(randomBytes)), rel.attrs[1] ?? NULL, NULL, NULL, list([ref(elId)]), ref(copyId),
    ]);
    this.removeFromList(rel.id, 4, elId);
    return copyId;
  }

  private setProperty(elId: number, edit: Extract<IfcEditOperation, { op: 'setProperty' }>): string {
    const found = this.findProperty(elId, edit.key, edit.pset, edit.name);
    if (found) {
      const { pset, propId, prop } = found;
      if (prop.type !== 'IFCPROPERTYSINGLEVALUE') {
        throw new SkipError(`"${pset.name}.${nodeString(prop.attrs[0])}" is a ${pretty(prop.type)}; only single-value properties can be edited here.`);
      }
      const value = buildValue(edit.value, edit.valueType ?? 'auto', prop.attrs[2]);
      const target = this.ownPset(elId, pset);
      const newProp = cloneEntity(prop);
      newProp.attrs[2] = value;
      const newPropId = this.create('IFCPROPERTYSINGLEVALUE', newProp.attrs);
      this.replaceInList(target, 4, propId, newPropId);
      const label = `${pset.name}.${nodeString(prop.attrs[0])}`;
      return pset.origin === 'type'
        ? `${label} changed on the element's type, so every element of that type gets the new value.`
        : `${label} set to ${display(edit.value)}.`;
    }

    // New property
    const psetName = edit.pset ?? (edit.key ? edit.key.slice(0, edit.key.indexOf('.')) : undefined);
    const propName = edit.name ?? (edit.key ? edit.key.slice(edit.key.indexOf('.') + 1) : undefined);
    if (!psetName || !propName || (edit.key && !edit.key.includes('.') && !edit.pset)) {
      throw new SkipError('A new property needs a property set name and a property name.');
    }
    const value = buildValue(edit.value, edit.valueType ?? 'auto', undefined);
    const propId = this.create('IFCPROPERTYSINGLEVALUE', [str(propName), NULL, value, NULL]);
    const existing = this.psetsOf(elId).find((p) => p.origin === 'instance' && p.name === psetName);
    if (existing) {
      const target = this.ownPset(elId, existing);
      const e = cloneEntity(this.get(target)!);
      const hp = e.attrs[4];
      e.attrs[4] = list([...(hp?.kind === 'list' ? hp.items : []), ref(propId)]);
      this.put(e);
      return `${psetName}.${propName} added with ${display(edit.value)}.`;
    }
    const el = this.mustGet(elId, 'Element');
    const owner = el.attrs[1] ?? NULL;
    const psetId = this.create('IFCPROPERTYSET', [str(newIfcGuid(randomBytes)), owner, str(psetName), NULL, list([ref(propId)])]);
    this.create('IFCRELDEFINESBYPROPERTIES', [str(newIfcGuid(randomBytes)), owner, NULL, NULL, list([ref(elId)]), ref(psetId)]);
    return `New property set "${psetName}" with ${propName} = ${display(edit.value)}.`;
  }

  private deleteProperty(elId: number, edit: Extract<IfcEditOperation, { op: 'deleteProperty' }>): string {
    const found = this.findProperty(elId, edit.key, edit.pset, edit.name);
    if (!found) throw new SkipError(`Property ${edit.key ?? `${edit.pset}.${edit.name}`} is not on this element.`);
    const { pset, propId, prop } = found;
    const label = `${pset.name}.${nodeString(prop.attrs[0])}`;
    const target = this.ownPset(elId, pset);
    const e = cloneEntity(this.get(target)!);
    const hp = e.attrs[4] as { kind: 'list'; items: StepNode[] };
    const remaining = hp.items.filter((n) => !(n.kind === 'ref' && n.id === propId));
    if (remaining.length > 0) {
      e.attrs[4] = list(remaining);
      this.put(e);
    } else {
      // An IfcPropertySet must hold at least one property: drop the set.
      for (const holder of this.referencersOf(target)) {
        const h = this.get(holder)!;
        if (h.type === 'IFCRELDEFINESBYPROPERTIES') this.remove(holder);
        else this.removeFromList(holder, 5, target, true);
      }
      this.remove(target);
    }
    return pset.origin === 'type' ? `${label} removed from the element's type (every element of that type).` : `${label} removed.`;
  }

  // ── Delete element ──────────────────────────────────────────────────────
  private deleteElement(elId: number): string {
    const el = this.mustGet(elId, 'Element');
    if (SPATIAL_OR_PROJECT.has(el.type)) throw new SkipError(`${pretty(el.type)} can't be deleted here; only building elements can.`);
    if (el.type.endsWith('TYPE') || el.type.endsWith('STYLE')) throw new SkipError('Type objects can\'t be deleted here.');

    const doomed: number[] = [];
    const collect = (id: number) => {
      if (doomed.includes(id)) return;
      doomed.push(id);
      for (const r of this.referencersOf(id)) {
        const rel = this.get(r);
        if (!rel) continue;
        const relatingIsId = rel.attrs[4]?.kind === 'ref' && (rel.attrs[4] as { id: number }).id === id;
        if (rel.type === 'IFCRELVOIDSELEMENT' && relatingIsId && rel.attrs[5]?.kind === 'ref') collect((rel.attrs[5] as { id: number }).id);
        if ((rel.type === 'IFCRELAGGREGATES' || rel.type === 'IFCRELNESTS') && relatingIsId && rel.attrs[5]?.kind === 'list') {
          for (const n of (rel.attrs[5] as { items: StepNode[] }).items) if (n.kind === 'ref') collect(n.id);
        }
      }
    };
    collect(elId);

    // Check first, change after: every reference must be one we know how to drop.
    for (const id of doomed) {
      if (!this.referencers.has(id)) throw new SkipError('Part of this element could not be traced safely, so it was left in place.');
      for (const r of this.referencersOf(id)) {
        if (doomed.includes(r)) continue;
        const t = this.typeOf(r) ?? '';
        if (!t.startsWith('IFCREL')) throw new SkipError(`It is referenced by a ${pretty(t)} (#${r}) that can't be updated safely, so it was left in place.`);
      }
    }
    for (const id of doomed) {
      for (const r of this.referencersOf(id)) {
        if (doomed.includes(r) || this.deleted.has(r)) continue;
        this.dropReference(r, id);
      }
    }
    for (const id of doomed) this.remove(id);
    const extra = doomed.length - 1;
    return extra > 0 ? `Deleted with ${extra} dependent part${extra === 1 ? '' : 's'} (openings or sub-parts).` : 'Deleted.';
  }

  /** Removes `id` from relationship `relId`; drops the relationship if it no longer makes sense. */
  private dropReference(relId: number, id: number) {
    const rel = this.get(relId);
    if (!rel) return;
    let dropRel = false;
    const next = cloneEntity(rel);
    next.attrs = rel.attrs.map((a) => {
      if (a.kind === 'ref' && a.id === id) { dropRel = true; return a; }
      if (a.kind === 'list' && a.items.some((n) => n.kind === 'ref' && n.id === id)) {
        const items = a.items.filter((n) => !(n.kind === 'ref' && n.id === id));
        if (items.length === 0) dropRel = true;
        return list(items);
      }
      return a;
    });
    if (dropRel) this.remove(relId);
    else this.put(next);
  }

  // ── Move ────────────────────────────────────────────────────────────────
  private move(elId: number, dx: number, dy: number, dz: number): string {
    if (![dx, dy, dz].every(Number.isFinite)) throw new SkipError('Move distances must be numbers.');
    if (dx === 0 && dy === 0 && dz === 0) throw new SkipError('Move distance is zero.');
    const el = this.mustGet(elId, 'Element');
    if (SPATIAL_OR_PROJECT.has(el.type)) throw new SkipError(`${pretty(el.type)} can't be moved here.`);
    const pl = el.attrs[5];
    if (pl?.kind !== 'ref') throw new SkipError('This element has no placement to move.');
    const lp = this.mustGet(pl.id, 'Placement');
    if (lp.type !== 'IFCLOCALPLACEMENT') throw new SkipError(`This element uses a ${pretty(lp.type)}, which can't be moved here.`);
    const axisRef = lp.attrs[1];
    if (axisRef?.kind !== 'ref') throw new SkipError('Placement has no position.');
    const axis = this.mustGet(axisRef.id, 'Placement axis');
    if (axis.type !== 'IFCAXIS2PLACEMENT3D') throw new SkipError(`Placement uses ${pretty(axis.type)}; only 3D placements can be moved here.`);
    const locRef = axis.attrs[0];
    if (locRef?.kind !== 'ref') throw new SkipError('Placement has no location point.');
    const loc = this.mustGet(locRef.id, 'Location point');
    const coords = loc.attrs[0]?.kind === 'list' ? loc.attrs[0].items.map((n) => Number((n as { raw: string }).raw)) : [];
    while (coords.length < 3) coords.push(0);

    const unit = this.lengthUnit();
    const world = [dx / unit, dy / unit, dz / unit];
    // Location is expressed in the PARENT placement's frame.
    const parentRot = lp.attrs[0]?.kind === 'ref' ? this.worldRotation(lp.attrs[0].id, 0) : IDENTITY;
    const local = mulTransposed(parentRot, world);
    const newPt = this.create('IFCCARTESIANPOINT', [list([real(coords[0] + local[0]), real(coords[1] + local[1]), real(coords[2] + local[2])])]);
    const newAxis = this.create('IFCAXIS2PLACEMENT3D', [ref(newPt), axis.attrs[1] ?? NULL, axis.attrs[2] ?? NULL]);

    // Placement used as ObjectPlacement by another product: give this element its own.
    const sharedWith = this.referencersOf(lp.id).filter((r) => {
      if (r === elId) return false;
      const t = this.typeOf(r) ?? '';
      return t !== 'IFCLOCALPLACEMENT' && !t.startsWith('IFCREL');
    });
    if (sharedWith.length === 0) {
      const next = cloneEntity(lp);
      next.attrs[1] = ref(newAxis);
      this.put(next);
    } else {
      const newLp = this.create('IFCLOCALPLACEMENT', [lp.attrs[0] ?? NULL, ref(newAxis)]);
      const nextEl = cloneEntity(el);
      nextEl.attrs[5] = ref(newLp);
      this.put(nextEl);
    }
    const parts = [['X', dx], ['Y', dy], ['Z', dz]].filter(([, v]) => v !== 0).map(([a, v]) => `${a} ${Number(v) > 0 ? '+' : ''}${Math.round(Number(v) * 1000)} mm`);
    return `Moved ${parts.join(', ')}.`;
  }

  /** Rotation (columns = local X, Y, Z axes in world) of a placement chain. */
  private worldRotation(placementId: number, depth: number): number[][] {
    if (depth > 64) throw new SkipError('Placement chain is too deep to resolve.');
    const lp = this.get(placementId);
    if (!lp || lp.type !== 'IFCLOCALPLACEMENT') throw new SkipError('Parent placement is not a local placement; the element can\'t be moved safely.');
    const parent = lp.attrs[0]?.kind === 'ref' ? this.worldRotation((lp.attrs[0] as { id: number }).id, depth + 1) : IDENTITY;
    const ax = lp.attrs[1]?.kind === 'ref' ? this.get((lp.attrs[1] as { id: number }).id) : null;
    const own = ax ? this.axisRotation(ax) : IDENTITY;
    return mul(parent, own);
  }

  private axisRotation(ax: StepEntity): number[][] {
    const dir = (n: StepNode | undefined, fallback: number[]) => {
      if (n?.kind !== 'ref') return fallback;
      const d = this.get(n.id);
      const items = d?.attrs[0]?.kind === 'list' ? d.attrs[0].items.map((i) => Number((i as { raw: string }).raw)) : fallback;
      while (items.length < 3) items.push(0);
      return normalize(items);
    };
    if (ax.type === 'IFCAXIS2PLACEMENT2D') {
      const x = dir(ax.attrs[1], [1, 0, 0]);
      return columns([x[0], x[1], 0], [-x[1], x[0], 0], [0, 0, 1]);
    }
    const z = dir(ax.attrs[1], [0, 0, 1]);
    let x = dir(ax.attrs[2], [1, 0, 0]);
    // Project X onto the plane perpendicular to Z (IFC's own rule).
    const d = dot(x, z);
    x = normalize([x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]]);
    if (!Number.isFinite(x[0])) x = Math.abs(z[0]) < 0.9 ? normalize(cross([0, 1, 0], z)) : normalize(cross([0, 0, 1], z));
    const y = cross(z, x);
    return columns(x, y, z);
  }

  /** Metres per file length unit (1 for metres, 0.001 for millimetres, 0.3048 for feet). */
  private lengthUnit(): number {
    if (this.lengthUnitMetres !== undefined) {
      if (this.lengthUnitMetres === null) throw new SkipError('The file\'s length unit could not be read, so moving was skipped.');
      return this.lengthUnitMetres;
    }
    const prefixes: Record<string, number> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6, NANO: 1e-9 };
    let found: number | null = null;
    // Prefer the unit in IfcProject's unit assignment; otherwise the first length unit.
    const candidates: number[] = [];
    let assignment: number[] = [];
    for (let k = 0; k < this.idx.count; k++) {
      const t = this.idx.typeNames[this.idx.typeCode[k]];
      if (t === 'IFCSIUNIT' || t === 'IFCCONVERSIONBASEDUNIT') {
        const text = this.idx.buf.toString('latin1', this.idx.start[k], this.idx.end[k]);
        if (text.includes('.LENGTHUNIT.')) candidates.push(this.idx.ids[k]);
      } else if (t === 'IFCUNITASSIGNMENT' && assignment.length === 0) {
        const e = parseEntity(this.idx.buf.toString('latin1', this.idx.start[k], this.idx.end[k]));
        assignment = e.attrs[0]?.kind === 'list' ? e.attrs[0].items.filter((n) => n.kind === 'ref').map((n) => (n as { id: number }).id) : [];
      }
    }
    const pick = candidates.find((c) => assignment.includes(c)) ?? candidates[0];
    if (pick !== undefined) {
      const u = this.get(pick)!;
      if (u.type === 'IFCSIUNIT') {
        const prefix = u.attrs[2]?.kind === 'enum' ? u.attrs[2].raw.replace(/\./g, '') : null;
        found = prefix ? prefixes[prefix] ?? null : 1;
      } else {
        // IfcConversionBasedUnit(Dimensions, UnitType, Name, ConversionFactor -> IfcMeasureWithUnit(value, unit))
        const cf = u.attrs[3]?.kind === 'ref' ? this.get(u.attrs[3].id) : null;
        const factor = nodeNumber(cf?.attrs[0]);
        const base = cf?.attrs[1]?.kind === 'ref' ? this.get(cf.attrs[1].id) : null;
        const basePrefix = base?.attrs[2]?.kind === 'enum' ? base.attrs[2].raw.replace(/\./g, '') : null;
        const baseScale = base?.type === 'IFCSIUNIT' ? (basePrefix ? prefixes[basePrefix] ?? null : 1) : null;
        found = factor !== null && baseScale !== null ? factor * baseScale : null;
      }
    }
    this.lengthUnitMetres = found;
    return this.lengthUnit();
  }

  // ── Change type ─────────────────────────────────────────────────────────
  private setType(elId: number, typeGuid: string): string {
    const el = this.mustGet(elId, 'Element');
    const typeId = this.idx.guidToId.get(typeGuid);
    if (typeId === undefined) throw new SkipError('The chosen type is not in this model file.');
    const type = this.mustGet(typeId, 'Type');
    if (!type.type.endsWith('TYPE') && !type.type.endsWith('STYLE')) throw new SkipError('The chosen item is not a type.');
    const cls = el.type.replace(/(STANDARDCASE|ELEMENTEDCASE)$/, '');
    if (type.type !== `${cls}TYPE` && type.type !== `${cls}STYLE` && type.type !== 'IFCBUILDINGELEMENTPROXYTYPE') {
      throw new SkipError(`A ${pretty(type.type)} can't be given to a ${pretty(el.type)}.`);
    }
    const current = this.typesOf(elId);
    if (current.length === 1 && current[0] === typeId) throw new SkipError('The element already has this type.');
    for (const r of this.referencersOf(elId)) {
      const rel = this.get(r);
      if (rel?.type === 'IFCRELDEFINESBYTYPE' && listHas(rel.attrs[4], elId)) this.removeFromList(r, 4, elId);
    }
    const existingRel = this.referencersOf(typeId).map((r) => this.get(r)).find((r) => r?.type === 'IFCRELDEFINESBYTYPE' && r.attrs[5]?.kind === 'ref' && (r.attrs[5] as { id: number }).id === typeId);
    if (existingRel) {
      const next = cloneEntity(existingRel);
      const items = next.attrs[4]?.kind === 'list' ? next.attrs[4].items : [];
      next.attrs[4] = list([...items, ref(elId)]);
      this.put(next);
    } else {
      this.create('IFCRELDEFINESBYTYPE', [str(newIfcGuid(randomBytes)), el.attrs[1] ?? NULL, NULL, NULL, list([ref(elId)]), ref(typeId)]);
    }
    return `Type changed to "${nodeString(type.attrs[2]) ?? pretty(type.type)}". The element's own shape is unchanged.`;
  }

  // ── List helpers ────────────────────────────────────────────────────────
  private removeFromList(entityId: number, attrIndex: number, id: number, emptyToNull = false) {
    const e = this.get(entityId);
    if (!e) return;
    const a = e.attrs[attrIndex];
    if (a?.kind !== 'list') return;
    const items = a.items.filter((n) => !(n.kind === 'ref' && n.id === id));
    if (items.length === 0 && !emptyToNull) { this.remove(entityId); return; }
    const next = cloneEntity(e);
    next.attrs[attrIndex] = items.length === 0 ? NULL : list(items);
    this.put(next);
  }

  private replaceInList(entityId: number, attrIndex: number, from: number, to: number) {
    const e = this.mustGet(entityId, 'Property set');
    const a = e.attrs[attrIndex];
    if (a?.kind !== 'list') throw new SkipError('Property set has no property list.');
    const next = cloneEntity(e);
    next.attrs[attrIndex] = list(a.items.map((n) => (n.kind === 'ref' && n.id === from ? ref(to) : n)));
    this.put(next);
  }

  // ── Output ──────────────────────────────────────────────────────────────
  private write(): Buffer[] {
    const idx = this.idx;
    const buf = this.source;
    const touched: number[] = [];
    for (const id of this.changed.keys()) if (!this.created.has(id)) touched.push(idx.indexOf(id));
    for (const id of this.deleted) if (!this.created.has(id)) touched.push(idx.indexOf(id));
    const unique = [...new Set(touched)].filter((k) => k >= 0).sort((a, b) => idx.start[a] - idx.start[b]);

    const chunks: Buffer[] = [];
    let cursor = 0;
    for (const k of unique) {
      const id = idx.ids[k];
      chunks.push(buf.subarray(cursor, idx.start[k]));
      let end = idx.end[k];
      if (this.deleted.has(id)) {
        // also drop the line break that followed the deleted entity
        if (buf[end] === 0x0d) end++;
        if (buf[end] === 0x0a) end++;
      } else {
        chunks.push(Buffer.from(serializeEntity(this.changed.get(id)!), 'latin1'));
      }
      cursor = end;
    }
    chunks.push(buf.subarray(cursor, idx.dataEnd));
    const eol = buf.includes('\r\n') ? '\r\n' : '\n';
    const before = idx.dataEnd > 0 && buf[idx.dataEnd - 1] !== 0x0a ? eol : '';
    const appended = [...this.created].filter((id) => !this.deleted.has(id)).sort((a, b) => a - b)
      .map((id) => serializeEntity(this.changed.get(id)!) + eol).join('');
    if (appended) chunks.push(Buffer.from(before + appended, 'latin1'));
    chunks.push(buf.subarray(idx.dataEnd));
    return chunks.filter((c) => c.length > 0);
  }

  /**
   * Checks the edited file for references to entities it doesn't define,
   * without building it: unchanged entities are scanned in the source
   * buffer, rewritten and new ones from their parsed form.
   */
  private danglingReferences(limit = 20): Array<{ fromId: number; missingId: number }> {
    const out: Array<{ fromId: number; missingId: number }> = [];
    const defined = (id: number) => !this.deleted.has(id) && (this.created.has(id) || this.idx.has(id));
    const touched = (id: number) => this.changed.has(id) || this.deleted.has(id);
    this.idx.forEachReference((k, refId) => {
      if (out.length < limit && !defined(refId)) out.push({ fromId: this.idx.ids[k], missingId: refId });
    }, (k) => !touched(this.idx.ids[k]));
    for (const e of this.changed.values()) {
      if (this.deleted.has(e.id)) continue;
      for (const r of entityRefs(e)) if (out.length < limit && !defined(r)) out.push({ fromId: e.id, missingId: r });
    }
    return out;
  }
}

// ── Value building ──────────────────────────────────────────────────────────
function buildValue(value: string | number | boolean | null, valueType: string, existing: StepNode | undefined): StepNode {
  if (value === null || value === '') return NULL;
  const existingType = existing?.kind === 'typed' ? existing.name : null;
  const asNumber = typeof value === 'number' ? value : Number(String(value).trim().replace(',', '.'));
  const asBool = parseBool(value);

  if (valueType === 'text') return typed('IFCLABEL', str(String(value)));
  if (valueType === 'real') { if (!Number.isFinite(asNumber)) throw new SkipError(`"${value}" is not a number.`); return typed('IFCREAL', real(asNumber)); }
  if (valueType === 'integer') { if (!Number.isInteger(asNumber)) throw new SkipError(`"${value}" is not a whole number.`); return typed('IFCINTEGER', int(asNumber)); }
  if (valueType === 'boolean') { if (asBool === null) throw new SkipError(`"${value}" is not yes/no.`); return typed('IFCBOOLEAN', enumv(asBool ? 'T' : 'F')); }

  // auto: keep the existing IFC value type
  if (existingType) {
    const inner = existing!.kind === 'typed' ? existing!.args[0] : undefined;
    if (existingType === 'IFCBOOLEAN' || existingType === 'IFCLOGICAL') {
      if (asBool === null) {
        if (existingType === 'IFCLOGICAL' && /^(unknown|u)$/i.test(String(value).trim())) return typed('IFCLOGICAL', enumv('U'));
        throw new SkipError(`"${value}" is not yes/no.`);
      }
      return typed(existingType, enumv(asBool ? 'T' : 'F'));
    }
    if (inner?.kind === 'number') {
      if (!Number.isFinite(asNumber)) throw new SkipError(`"${value}" is not a number, and this property holds numbers.`);
      const isInt = /INTEGER|COUNTMEASURE|NUMERICMEASURE$/.test(existingType) && !inner.raw.includes('.');
      if (isInt && !Number.isInteger(asNumber)) throw new SkipError(`"${value}" is not a whole number, and this property holds whole numbers.`);
      return typed(existingType, isInt ? int(asNumber) : real(asNumber));
    }
    if (inner?.kind === 'enum') {
      return typed(existingType, enumv(String(value).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')));
    }
    return typed(existingType, str(String(value)));
  }
  if (typeof value === 'boolean') return typed('IFCBOOLEAN', enumv(value ? 'T' : 'F'));
  if (typeof value === 'number') return Number.isInteger(value) ? typed('IFCINTEGER', int(value)) : typed('IFCREAL', real(value));
  return typed('IFCLABEL', str(String(value)));
}

function parseBool(v: string | number | boolean): boolean | null {
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 't', '.t.', 'نعم'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'f', '.f.', 'لا'].includes(s)) return false;
  return null;
}

function display(v: unknown): string {
  return v === null || v === '' ? 'empty' : typeof v === 'string' ? `"${v}"` : String(v);
}

function pretty(type: string): string {
  return type.replace(/^IFC/, 'Ifc').toLowerCase().replace(/^ifc/, 'Ifc');
}

function listHas(n: StepNode | undefined, id: number): boolean {
  return n?.kind === 'list' && n.items.some((i) => i.kind === 'ref' && i.id === id);
}

function cloneEntity(e: StepEntity): StepEntity {
  return { id: e.id, type: e.type, attrs: [...e.attrs] };
}

// ── 3x3 rotation helpers (row-major arrays) ─────────────────────────────────
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
function columns(x: number[], y: number[], z: number[]) { return [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]]; }
function mul(a: number[][], b: number[][]) {
  return a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
}
function mulTransposed(m: number[][], v: number[]) {
  return [0, 1, 2].map((j) => m[0][j] * v[0] + m[1][j] * v[1] + m[2][j] * v[2]);
}
function dot(a: number[], b: number[]) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: number[], b: number[]) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function normalize(v: number[]) { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }

// Exported for tests.
export const __test = { buildValue, decodeStepString };
