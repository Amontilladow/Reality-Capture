import type { Drawing } from '../../lib/api/drawings.api';
import type { GroupedDrawings } from '../../lib/drawing-groups';
import { TrashIcon } from '../ui/icons';

export interface DrawingRowHandlers {
  activeDrawingId: string | null;
  onSelect: (id: string) => void;
  onDelete: (drawing: Drawing) => void;
  selecting?: boolean;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
}

/** Sidebar list of drawings grouped building → level, with an "Unassigned" group last. */
export function DrawingGroupList({ groups, ...handlers }: { groups: GroupedDrawings } & DrawingRowHandlers) {
  return (
    <div className="space-y-2">
      {groups.buildingGroups.map(({ building, levelGroups }) => (
        <details key={building.id} open>
          <summary className="cursor-pointer select-none text-xs font-semibold text-ink-500 px-2 py-2 hover:text-ink-300">
            {building.name}
          </summary>
          <div className="pl-2 space-y-2 mt-2">
            {levelGroups.map(({ level, drawings }) => (
              <div key={level?.id ?? '__no-level__'}>
                <div className="text-xs font-medium text-ink-500 px-2 py-2">
                  {level?.name ?? 'No level'}
                </div>
                <div className="space-y-2">
                  {drawings.map((d) => <DrawingRow key={d.id} drawing={d} {...handlers} />)}
                </div>
              </div>
            ))}
          </div>
        </details>
      ))}

      {groups.unassigned.length > 0 && (
        <details open>
          <summary className="cursor-pointer select-none text-xs font-semibold text-ink-500 px-2 py-2 hover:text-ink-300">
            Unassigned
          </summary>
          <div className="pl-2 space-y-2 mt-2">
            {groups.unassigned.map((d) => <DrawingRow key={d.id} drawing={d} {...handlers} />)}
          </div>
        </details>
      )}
    </div>
  );
}

function DrawingRow({
  drawing, activeDrawingId, onSelect, onDelete, selecting, selectedIds, onToggleSelect,
}: { drawing: Drawing } & DrawingRowHandlers) {
  const active = activeDrawingId === drawing.id;
  return (
    <div className={`w-full flex items-center gap-2 rounded text-sm transition-colors ${active ? 'bg-signal text-on-signal' : 'text-ink-300 hover:bg-base-700'}`}>
      {selecting && (
        <input
          type="checkbox"
          checked={selectedIds?.has(drawing.id) ?? false}
          onChange={() => onToggleSelect?.(drawing.id)}
          className="ml-4 shrink-0"
        />
      )}
      <button
        onClick={() => (selecting ? onToggleSelect?.(drawing.id) : onSelect(drawing.id))}
        className="flex-1 min-w-0 text-left px-4 py-2"
      >
        <div className="font-medium truncate">{drawing.title}</div>
      </button>
      {!selecting && (
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(drawing); }}
          className={`shrink-0 mr-2 ${active ? 'text-on-signal/70 hover:text-on-signal' : 'text-ink-500 hover:text-danger'}`}
          title="Delete drawing"
        >
          <TrashIcon className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
