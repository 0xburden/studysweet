'use client';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export type UploadItem = { id: string; file: File };

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function Row({ item, index, count, onRemove, onMove }: {
  item: UploadItem;
  index: number;
  count: number;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-lg border bg-surface px-2 py-2 text-sm ${isDragging ? 'z-10 border-brand-500 shadow-md' : 'border-gray-200'}`}
      data-testid="file-row"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${item.file.name}`}
        className="cursor-grab touch-none px-1 text-gray-400 hover:text-gray-700 active:cursor-grabbing"
      >
        ⋮⋮
      </button>
      <span className="w-5 shrink-0 text-right text-xs font-semibold text-brand-700">{index + 1}</span>
      <span className="min-w-0 flex-1 truncate" title={item.file.name}>{item.file.name}</span>
      <span className="shrink-0 text-xs text-gray-500">{formatBytes(item.file.size)}</span>
      <div className="flex shrink-0 sm:hidden">
        <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)} className="px-1 text-gray-500 disabled:opacity-30">↑</button>
        <button type="button" aria-label="Move down" disabled={index === count - 1} onClick={() => onMove(1)} className="px-1 text-gray-500 disabled:opacity-30">↓</button>
      </div>
      <button type="button" onClick={onRemove} aria-label={`Remove ${item.file.name}`} className="shrink-0 rounded px-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
        ✕
      </button>
    </li>
  );
}

/** Drag-to-reorder file list. Order = lecture order in the guide. */
export function FileList({ items, onChange }: { items: UploadItem[]; onChange: (items: UploadItem[]) => void }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = items.findIndex((i) => i.id === e.active.id);
    const to = items.findIndex((i) => i.id === e.over!.id);
    onChange(arrayMove(items, from, to));
  };
  if (items.length === 0) return null;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <ol className="space-y-1.5">
          {items.map((item, i) => (
            <Row
              key={item.id}
              item={item}
              index={i}
              count={items.length}
              onRemove={() => onChange(items.filter((x) => x.id !== item.id))}
              onMove={(dir) => onChange(arrayMove(items, i, i + dir))}
            />
          ))}
        </ol>
      </SortableContext>
      {items.length > 1 ? <p className="mt-1.5 text-xs text-gray-500">Drag to set the lecture order in the guide.</p> : null}
    </DndContext>
  );
}
