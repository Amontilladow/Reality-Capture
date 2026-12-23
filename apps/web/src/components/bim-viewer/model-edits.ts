import { useCallback, useEffect, useState } from 'react';
import type { IfcEditOperation } from '../../lib/api/bim.api';

// Unsaved edits for one model, kept in the browser (localStorage) until the
// user saves them as a new version or discards them, so a refresh or a lost
// connection on site doesn't lose work. Like Trimble Connect and BIMcollab,
// edits are collected first and written to the file in one save; like
// Bonsai, the save never changes the original file.

export type PendingEdit = IfcEditOperation & {
  /** For new properties: marks the edit as an added property, so later edits update it. */
  isNew?: boolean;
  /** For a type change: the new type's name, for the change list. */
  label?: string;
  /** The element's name and class, for the change list. */
  elementName?: string;
};

const storageKey = (modelId: string) => `m4os.bim-edits.${modelId}`;

function load(modelId: string): PendingEdit[] {
  try {
    const raw = localStorage.getItem(storageKey(modelId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function propKey(e: PendingEdit): string | null {
  if (e.op !== 'setProperty' && e.op !== 'deleteProperty') return null;
  return e.key ?? (e.pset && e.name ? `${e.pset}.${e.name}` : null);
}

/**
 * Adds an edit to the list, merging it with earlier edits to the same
 * thing: the latest value for a property or attribute wins, moves add up,
 * a delete makes the element's other edits moot.
 */
export function mergeEdit(list: PendingEdit[], edit: PendingEdit): PendingEdit[] {
  const sameGuid = (e: PendingEdit) => e.guid === edit.guid;
  switch (edit.op) {
    case 'deleteElement':
      return [...list.filter((e) => !sameGuid(e)), edit];
    case 'setAttribute':
      return [...list.filter((e) => !(sameGuid(e) && e.op === 'setAttribute' && e.attribute === edit.attribute)), edit];
    case 'setType':
      return [...list.filter((e) => !(sameGuid(e) && e.op === 'setType')), edit];
    case 'move': {
      const prev = list.find((e) => sameGuid(e) && e.op === 'move') as Extract<PendingEdit, { op: 'move' }> | undefined;
      const rest = list.filter((e) => !(sameGuid(e) && e.op === 'move'));
      const sum = prev ? { ...edit, dx: round(prev.dx + edit.dx), dy: round(prev.dy + edit.dy), dz: round(prev.dz + edit.dz) } : edit;
      return sum.dx === 0 && sum.dy === 0 && sum.dz === 0 ? rest : [...rest, sum];
    }
    case 'setProperty':
    case 'deleteProperty': {
      const key = propKey(edit);
      const earlier = list.find((e) => sameGuid(e) && propKey(e) === key);
      const rest = list.filter((e) => !(sameGuid(e) && propKey(e) === key));
      if (edit.op === 'deleteProperty' && earlier?.isNew) return rest; // added then removed: nothing to save
      if (edit.op === 'setProperty' && earlier?.isNew) return [...rest, { ...edit, isNew: true }];
      return [...rest, edit];
    }
    default:
      return list;
  }
}

function round(n: number) {
  return Math.round(n * 1e6) / 1e6;
}

export function useModelEdits(modelId: string | undefined) {
  const [edits, setEdits] = useState<PendingEdit[]>(() => (modelId ? load(modelId) : []));

  useEffect(() => {
    setEdits(modelId ? load(modelId) : []);
  }, [modelId]);

  useEffect(() => {
    if (!modelId) return;
    try {
      if (edits.length === 0) localStorage.removeItem(storageKey(modelId));
      else localStorage.setItem(storageKey(modelId), JSON.stringify(edits));
    } catch {
      /* storage full or blocked: edits still live in memory */
    }
  }, [modelId, edits]);

  const add = useCallback((edit: PendingEdit) => setEdits((list) => mergeEdit(list, edit)), []);
  const removeAt = useCallback((index: number) => setEdits((list) => list.filter((_, i) => i !== index)), []);
  const removeWhere = useCallback((pred: (e: PendingEdit) => boolean) => setEdits((list) => list.filter((e) => !pred(e))), []);
  const clear = useCallback(() => setEdits([]), []);

  return { edits, add, removeAt, removeWhere, clear };
}

/** The edits to send: drops the browser-only fields. */
export function toOperations(edits: PendingEdit[]): IfcEditOperation[] {
  return edits.map((e) => {
    const op: Record<string, unknown> = { ...e };
    delete op.isNew;
    delete op.label;
    delete op.elementName;
    return op as IfcEditOperation;
  });
}

/** One plain-language line per edit, for the change list. */
export function describeEdit(e: PendingEdit): string {
  switch (e.op) {
    case 'setAttribute': return e.value ? `${e.attribute}: "${e.value}"` : `${e.attribute} cleared`;
    case 'setProperty': return `${propKey(e)}: ${e.value === null || e.value === '' ? 'empty' : String(e.value)}${e.isNew ? ' (new)' : ''}`;
    case 'deleteProperty': return `${propKey(e)} removed`;
    case 'deleteElement': return 'Element deleted';
    case 'move': {
      const parts = (['dx', 'dy', 'dz'] as const)
        .filter((k) => e[k] !== 0)
        .map((k) => `${k === 'dx' ? 'X' : k === 'dy' ? 'Y' : 'Z'} ${e[k] > 0 ? '+' : ''}${Math.round(e[k] * 1000)} mm`);
      return `Moved ${parts.join(', ')}`;
    }
    case 'setType': return `Type changed${e.label ? ` to ${e.label}` : ''}`;
    default: return 'Change';
  }
}

const STAGE_LABELS: Record<string, string> = {
  applying_edits: 'writing the new IFC file',
  downloading: 'reading the file',
  parsing: 'reading the model',
  extracting_hierarchy: 'reading levels and spaces',
  extracting_properties: 'reading properties',
  extracting_quantities: 'reading quantities',
  extracting_materials: 'reading materials',
  extracting_classifications: 'reading classifications',
  extracting_relationships: 'reading relationships',
  generating_fragments: 'preparing the 3D view',
  uploading_fragments: 'preparing the 3D view',
  finalizing: 'finishing',
};

export function stageLabel(stage: string | null | undefined): string {
  if (!stage) return 'starting';
  return STAGE_LABELS[stage] ?? stage.replace(/_/g, ' ');
}
