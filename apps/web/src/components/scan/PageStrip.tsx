import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// The pages of a scan as thumbnails: tap one to work on it, press and hold to drag it to a new place.
export interface StripPage { id: string; thumb: string }

function Thumb({ page, index, selected, disabled, onSelect }: { page: StripPage; index: number; selected: boolean; disabled: boolean; onSelect: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id, disabled });
  return (
    <button
      ref={setNodeRef} type="button" {...attributes} {...listeners} onClick={() => { if (!disabled) onSelect(); }}
      aria-label={`Page ${index + 1}`} aria-current={selected}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`shrink-0 rounded border-2 bg-base-900 p-2 select-none ${selected ? 'border-blueprint' : 'border-base-600'} ${isDragging ? 'relative z-10 shadow-xl' : ''}`}
    >
      <img src={page.thumb} alt="" className="h-24 w-auto pointer-events-none" draggable={false} />
      <span className="block text-xs text-ink-500 mt-2">{index + 1}</span>
    </button>
  );
}

export function PageStrip({ pages, selectedId, disabled, onSelect, onReorder }: {
  pages: StripPage[]; selectedId: string | null; disabled: boolean;
  onSelect: (id: string) => void; onReorder: (from: number, to: number) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A short hold, so that swiping the strip still scrolls it.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    // Space picks a page up; Enter is left to select it.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onReorder(pages.findIndex((p) => p.id === active.id), pages.findIndex((p) => p.id === over.id));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={pages.map((p) => p.id)} strategy={horizontalListSortingStrategy}>
        <div className="flex gap-2 overflow-x-auto pb-2">
          {pages.map((p, i) => <Thumb key={p.id} page={p} index={i} selected={p.id === selectedId} disabled={disabled} onSelect={() => onSelect(p.id)} />)}
        </div>
      </SortableContext>
    </DndContext>
  );
}
