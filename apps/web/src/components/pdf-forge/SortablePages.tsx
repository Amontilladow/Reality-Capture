import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { EASE_OUT_CSS } from '../../lib/motion';

// The page numbers of a PDF as a grid that can be dragged into a new order, by mouse, finger or keyboard
// (Space picks a page up, the arrows move it, Space drops it, Escape cancels). A tap still just picks a page.
export function SortablePages({ order, selected, onSelect, onReorder }: {
  order: number[];
  /** Position of the picked page, or null. */
  selected: number | null;
  onSelect: (position: number) => void;
  onReorder: (order: number[], movedTo: number) => void;
}) {
  const sensors = useSensors(
    // A few pixels of travel before a drag starts, so a click or tap is still a click.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = order.indexOf(Number(active.id));
    const to = order.indexOf(Number(over.id));
    onReorder(arrayMove(order, from, to), to);
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={order} strategy={rectSortingStrategy}>
        <div className="flex flex-wrap gap-2" role="listbox" aria-label="Page order">
          {order.map((n, i) => (
            <PageChip key={n} page={n} picked={selected === i} moved={n !== i + 1} onSelect={() => onSelect(i)} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function PageChip({ page, picked, moved, onSelect }: { page: number; picked: boolean; moved: boolean; onSelect: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page,
    transition: { duration: 220, easing: EASE_OUT_CSS },
  });
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      role="option"
      aria-selected={picked}
      aria-roledescription="draggable page"
      onClick={onSelect}
      // touch-none: a finger on a page number drags the page instead of scrolling the panel.
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`relative min-w-10 min-h-10 px-2 rounded-md border text-sm font-bold tabular-nums touch-none cursor-grab active:cursor-grabbing ${isDragging ? 'z-10 scale-110 shadow-xl' : ''} ${picked ? 'border-blueprint bg-blueprint text-base-950' : moved ? 'border-blueprint/60 text-ink-100 bg-base-900' : 'border-base-600 text-ink-300 bg-base-900'}`}
    >
      {page}
    </button>
  );
}
