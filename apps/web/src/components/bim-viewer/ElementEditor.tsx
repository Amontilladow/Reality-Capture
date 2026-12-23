import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getModelTypes, type BimElementDetail } from '../../lib/api/bim.api';
import { confirmDialog } from '../../store/confirm.store';
import { Listbox } from '../ui/Listbox';
import { describeEdit, propKey, type PendingEdit } from './model-edits';

// Edit panel for one element, shown in place of the read-only Element and
// Properties sections while the viewer is in edit mode. Patterns follow the
// leading IFC tools: properties edited inline per property set (Trimble
// Connect, BIMcollab), type properties flagged as affecting every element of
// the type, and geometry-level edits limited to what can be written to the
// IFC file reliably (delete, move, change type), as in Bonsai.

const SPATIAL = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE']);

const VALUE_TYPES: Array<{ value: 'text' | 'real' | 'integer' | 'boolean'; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'real', label: 'Number' },
  { value: 'integer', label: 'Whole number' },
  { value: 'boolean', label: 'Yes / No' },
];

function normaliseProperties(raw: unknown): Record<string, unknown> {
  let p = raw;
  if (typeof p === 'string') {
    try { p = JSON.parse(p); } catch { p = {}; }
  }
  return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
}

function valueText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (v === 'T' || v === '.T.') return 'Yes';
  if (v === 'F' || v === '.F.') return 'No';
  return String(v);
}

export function ElementEditor({
  element, projectId, modelId, edits, onAdd, onRemoveWhere,
}: {
  element: BimElementDetail;
  projectId: string;
  modelId: string;
  edits: PendingEdit[];
  onAdd: (edit: PendingEdit) => void;
  onRemoveWhere: (pred: (e: PendingEdit) => boolean) => void;
}) {
  const guid = element.ifcGuid;
  const elementName = `${element.ifcName ?? element.ifcType.replace('IFC', '')}`;
  const mine = edits.filter((e) => e.guid === guid);
  const deleted = mine.some((e) => e.op === 'deleteElement');
  const spatial = SPATIAL.has(element.ifcType.toUpperCase());

  const props = useMemo(() => normaliseProperties(element.properties), [element.properties]);
  const typeInfo = props.__type as { guid?: string | null; name?: string | null } | undefined;
  const typePsets = new Set(Array.isArray(props.__typePsets) ? (props.__typePsets as string[]) : []);

  // Effective property list: stored values with this session's edits on top.
  const rows = useMemo(() => {
    type Row = { key: string; name: string; value: unknown; edited: boolean; removed: boolean; isNew: boolean };
    const map = new Map<string, Omit<Row, 'key' | 'name'>>();
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('__') || !k.includes('.')) continue;
      map.set(k, { value: v, edited: false, removed: false, isNew: false });
    }
    for (const e of mine) {
      const k = propKey(e);
      if (!k) continue;
      if (e.op === 'setProperty') map.set(k, { value: e.value, edited: true, removed: false, isNew: Boolean(e.isNew) });
      if (e.op === 'deleteProperty') map.set(k, { value: map.get(k)?.value ?? null, isNew: false, edited: true, removed: true });
    }
    const groups = new Map<string, Row[]>();
    for (const [key, r] of map) {
      const dot = key.indexOf('.');
      const pset = key.slice(0, dot);
      const list = groups.get(pset) ?? [];
      list.push({ key, name: key.slice(dot + 1), ...r });
      groups.set(pset, list);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [props, mine]);

  const attr = (name: 'Name' | 'Description' | 'ObjectType' | 'Tag', stored: unknown) => {
    const e = mine.find((x) => x.op === 'setAttribute' && x.attribute === name) as Extract<PendingEdit, { op: 'setAttribute' }> | undefined;
    return { value: e ? e.value ?? '' : valueText(stored), edited: Boolean(e) };
  };

  const typesQuery = useQuery({
    queryKey: ['bim-model-types', projectId, modelId, element.ifcType],
    queryFn: () => getModelTypes(projectId, modelId, element.ifcType),
    enabled: !spatial,
    staleTime: 5 * 60 * 1000,
  });

  const [newProp, setNewProp] = useState({ pset: '', name: '', value: '', valueType: 'text' as 'text' | 'real' | 'integer' | 'boolean' });
  const [newPropError, setNewPropError] = useState<string | null>(null);
  const [move, setMove] = useState({ dx: '', dy: '', dz: '' });
  const [moveError, setMoveError] = useState<string | null>(null);

  if (deleted) {
    return (
      <div className="space-y-2 rounded-lg border border-danger/40 bg-danger/10 p-4 text-sm">
        <p className="font-medium text-danger">{elementName} will be deleted when you save.</p>
        <p className="text-xs text-ink-300">Its openings and sub-parts go with it. The original file keeps it.</p>
        <button type="button" className="btn-secondary w-full text-sm" onClick={() => onRemoveWhere((e) => e.guid === guid && e.op === 'deleteElement')}>
          Undo delete
        </button>
      </div>
    );
  }

  function commitAttribute(name: 'Name' | 'Description' | 'ObjectType' | 'Tag', stored: unknown, value: string) {
    const original = valueText(stored);
    if (value === original) {
      onRemoveWhere((e) => e.guid === guid && e.op === 'setAttribute' && e.attribute === name);
      return;
    }
    onAdd({ op: 'setAttribute', guid, attribute: name, value: value === '' ? null : value, elementName });
  }

  function commitProperty(key: string, stored: unknown, value: string, isNew: boolean) {
    if (!isNew && value === valueText(stored)) {
      onRemoveWhere((e) => e.guid === guid && propKey(e) === key && e.op === 'setProperty');
      return;
    }
    if (isNew) {
      const dot = key.indexOf('.');
      onAdd({ op: 'setProperty', guid, pset: key.slice(0, dot), name: key.slice(dot + 1), value, valueType: 'auto', isNew: true, elementName });
    } else {
      onAdd({ op: 'setProperty', guid, key, value, valueType: 'auto', elementName });
    }
  }

  function addProperty() {
    const pset = newProp.pset.trim();
    const name = newProp.name.trim();
    if (!pset || !name) { setNewPropError('Enter a property set and a property name.'); return; }
    if (pset.includes('.') ) { setNewPropError('A property set name can\'t contain a dot.'); return; }
    let value: string | number | boolean = newProp.value;
    if (newProp.valueType === 'real' || newProp.valueType === 'integer') {
      const n = Number(newProp.value.replace(',', '.'));
      if (!Number.isFinite(n) || (newProp.valueType === 'integer' && !Number.isInteger(n))) {
        setNewPropError(newProp.valueType === 'integer' ? 'Enter a whole number.' : 'Enter a number.');
        return;
      }
      value = n;
    }
    if (newProp.valueType === 'boolean') value = /^(y|yes|true|1|نعم)$/i.test(newProp.value.trim());
    onAdd({ op: 'setProperty', guid, pset, name, value, valueType: newProp.valueType, isNew: true, elementName });
    setNewProp({ pset, name: '', value: '', valueType: newProp.valueType });
    setNewPropError(null);
  }

  function addMove() {
    const parse = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')) / 1000);
    const d = { dx: parse(move.dx), dy: parse(move.dy), dz: parse(move.dz) };
    if (![d.dx, d.dy, d.dz].every(Number.isFinite)) { setMoveError('Enter distances in millimetres.'); return; }
    if (d.dx === 0 && d.dy === 0 && d.dz === 0) { setMoveError('Enter at least one distance.'); return; }
    onAdd({ op: 'move', guid, ...d, elementName });
    setMove({ dx: '', dy: '', dz: '' });
    setMoveError(null);
  }

  async function deleteElement() {
    const ok = await confirmDialog({
      title: `Delete ${elementName}?`,
      message: 'It is removed from the new version when you save, with its openings and sub-parts. The original file keeps it.',
      confirmLabel: 'Delete element',
    });
    if (ok) onAdd({ op: 'deleteElement', guid, elementName });
  }

  const pendingType = mine.find((e) => e.op === 'setType') as Extract<PendingEdit, { op: 'setType' }> | undefined;
  const typeOptions = (typesQuery.data ?? []).filter((t) => t.guid);
  const psetNames = rows.map(([p]) => p);
  const name = attr('Name', element.ifcName);
  const description = attr('Description', element.ifcDescription);
  const objectType = attr('ObjectType', props.objectType);
  const tag = attr('Tag', props.tag);

  return (
    <div className="space-y-4 text-sm">
      <div className="border-b border-base-600 pb-4">
        <h4 className="mb-2 text-xs font-semibold text-ink-500">Element</h4>
        <div className="space-y-2">
          <EditableField label="Name" value={name.value} edited={name.edited} onCommit={(v) => commitAttribute('Name', element.ifcName, v)} />
          <EditableField label="Description" value={description.value} edited={description.edited} onCommit={(v) => commitAttribute('Description', element.ifcDescription, v)} />
          <EditableField label="Object type" value={objectType.value} edited={objectType.edited} onCommit={(v) => commitAttribute('ObjectType', props.objectType, v)} />
          {!spatial && <EditableField label="Tag" value={tag.value} edited={tag.edited} onCommit={(v) => commitAttribute('Tag', props.tag, v)} placeholder="Element mark" />}
          <div className="flex justify-between gap-2 pt-2 text-xs text-ink-500">
            <span>{element.ifcType.replace('IFC', '')}</span>
            <span className="font-mono">{guid}</span>
          </div>
        </div>
      </div>

      {!spatial && (
        <div className="border-b border-base-600 pb-4">
          <h4 className="mb-2 text-xs font-semibold text-ink-500">Type</h4>
          <p className="mb-2 text-ink-100">
            {pendingType ? <span className="text-warn">{pendingType.label ?? 'New type'} (unsaved)</span> : typeInfo?.name ?? (typeInfo ? 'Unnamed type' : 'No type')}
          </p>
          {typeOptions.length > 0 ? (
            <Listbox
              id="ee-type"
              aria-label="Change type"
              className="field-input text-sm"
              value={pendingType?.typeGuid ?? typeInfo?.guid ?? ''}
              onChange={(e) => {
                const t = typeOptions.find((o) => o.guid === e.target.value);
                if (!t) return;
                if (t.guid === typeInfo?.guid) onRemoveWhere((x) => x.guid === guid && x.op === 'setType');
                else onAdd({ op: 'setType', guid, typeGuid: t.guid, label: t.name ?? 'Unnamed type', elementName });
              }}
            >
              {!typeInfo?.guid && <option value="">Choose a type</option>}
              {typeOptions.map((t) => (
                <option key={t.guid} value={t.guid}>{`${t.name ?? 'Unnamed type'} (${t.elementCount})`}</option>
              ))}
            </Listbox>
          ) : (
            <p className="text-xs text-ink-500">
              {typesQuery.isLoading ? 'Loading types…' : 'No other types of this kind are listed for this model. Models processed before 24 Dec 2026 list types after a reprocess.'}
            </p>
          )}
          <p className="mt-2 text-xs text-ink-500">Changing the type changes the element's type data; its shape stays as modelled.</p>
        </div>
      )}

      <div className="border-b border-base-600 pb-4">
        <h4 className="mb-2 text-xs font-semibold text-ink-500">Properties</h4>
        {rows.length === 0 && <p className="text-xs text-ink-500">No properties yet. Add one below.</p>}
        <div className="space-y-4">
          {rows.map(([pset, list]) => (
            <div key={pset}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-ink-300 break-all">{pset}</span>
                {typePsets.has(pset) && (
                  <span className="rounded bg-warn/10 px-2 py-0 text-xs text-warn" title="This set is held on the element's type">
                    From type{typeInfo?.name ? `: ${typeInfo.name}` : ''}
                  </span>
                )}
              </div>
              {typePsets.has(pset) && <p className="mb-2 text-xs text-ink-500">A change here applies to every element of this type.</p>}
              <div className="space-y-2">
                {list.map((r) => (
                  <div key={r.key} className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      {r.removed ? (
                        <div className="flex items-center justify-between gap-2 rounded border border-dashed border-base-600 px-2 py-2 text-xs">
                          <span className="text-ink-500 line-through break-all">{r.name}</span>
                          <button type="button" className="text-blueprint" onClick={() => onRemoveWhere((e) => e.guid === guid && propKey(e) === r.key && e.op === 'deleteProperty')}>Undo</button>
                        </div>
                      ) : (
                        <EditableField
                          label={r.name}
                          value={valueText(r.value)}
                          edited={r.edited}
                          onCommit={(v) => commitProperty(r.key, props[r.key], v, r.isNew)}
                        />
                      )}
                    </div>
                    {!r.removed && (
                      <button
                        type="button"
                        className="mb-2 shrink-0 rounded px-2 py-2 text-xs text-ink-500 hover:bg-danger/10 hover:text-danger"
                        aria-label={`Remove ${r.name}`}
                        title={`Remove ${r.name}`}
                        onClick={() => onAdd({ op: 'deleteProperty', guid, key: r.key, elementName, ...(r.isNew ? { pset, name: r.name } : {}) })}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-2 rounded-lg border border-base-600 p-2">
          <p className="text-xs font-semibold text-ink-300">Add a property</p>
          <input
            className="field-input w-full text-sm" placeholder="Property set, e.g. Pset_WallCommon" list="ee-psets"
            value={newProp.pset} onChange={(e) => setNewProp({ ...newProp, pset: e.target.value })} aria-label="Property set"
          />
          <datalist id="ee-psets">{psetNames.map((p) => <option key={p} value={p} />)}</datalist>
          <input
            className="field-input w-full text-sm" placeholder="Property name" aria-label="Property name"
            value={newProp.name} onChange={(e) => setNewProp({ ...newProp, name: e.target.value })}
          />
          <div className="flex gap-2">
            <input
              className="field-input min-w-0 flex-1 text-sm" placeholder={newProp.valueType === 'boolean' ? 'Yes or No' : 'Value'} aria-label="Value"
              value={newProp.value} onChange={(e) => setNewProp({ ...newProp, value: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') addProperty(); }}
            />
            <Listbox
              id="ee-vtype" aria-label="Value type" className="field-input w-32 text-sm" value={newProp.valueType}
              onChange={(e) => setNewProp({ ...newProp, valueType: e.target.value as typeof newProp.valueType })}
            >
              {VALUE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Listbox>
          </div>
          {newPropError && <p className="text-xs text-danger">{newPropError}</p>}
          <button type="button" className="btn-secondary w-full text-sm" onClick={addProperty}>Add property</button>
        </div>
      </div>

      {!spatial && (
        <div className="border-b border-base-600 pb-4">
          <h4 className="mb-2 text-xs font-semibold text-ink-500">Move</h4>
          <p className="mb-2 text-xs text-ink-500">Distances in millimetres along the model's X (east), Y (north) and Z (up). Openings and parts placed on it move too.</p>
          <div className="grid grid-cols-3 gap-2">
            {(['dx', 'dy', 'dz'] as const).map((k) => (
              <label key={k} className="text-xs text-ink-500">
                {k === 'dx' ? 'X' : k === 'dy' ? 'Y' : 'Z'} mm
                <input
                  inputMode="decimal" className="field-input mt-2 w-full text-sm" placeholder="0"
                  value={move[k]} onChange={(e) => setMove({ ...move, [k]: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') addMove(); }}
                />
              </label>
            ))}
          </div>
          {moveError && <p className="mt-2 text-xs text-danger">{moveError}</p>}
          <button type="button" className="btn-secondary mt-2 w-full text-sm" onClick={addMove}>Add move</button>
        </div>
      )}

      {!spatial && (
        <div className="pb-2">
          <button type="button" className="btn-secondary w-full text-sm !text-danger" onClick={deleteElement}>
            Delete element
          </button>
        </div>
      )}

      {mine.length > 0 && (
        <div className="rounded-lg border border-warn/40 bg-warn/5 p-2">
          <p className="mb-2 text-xs font-semibold text-warn">Unsaved changes to this element</p>
          <ul className="space-y-2 text-xs text-ink-300">
            {mine.map((e, i) => <li key={i} className="break-all">{describeEdit(e)}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function EditableField({
  label, value, edited, onCommit, placeholder,
}: {
  label: string; value: string; edited: boolean; onCommit: (value: string) => void; placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="block text-xs text-ink-500">
      <span className="flex items-center gap-2 break-all">
        {label}
        {edited && <span className="rounded bg-warn/10 px-2 text-xs text-warn">edited</span>}
      </span>
      <input
        className={`field-input mt-2 w-full text-sm ${edited ? 'border-warn/60' : ''}`}
        value={shown}
        placeholder={placeholder}
        dir="auto"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') { setDraft(null); (e.target as HTMLInputElement).blur(); }
        }}
      />
    </label>
  );
}
