import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type Modifier,
  type ScreenReaderInstructions,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { RowActions } from '@/components/ui';
import { cn } from '@/lib/cn';
import { coverageText, sectionBefore, topicCaption, type DraftTopic } from './topic-model';

export interface TopicPlanListProps {
  topics: readonly DraftTopic[];
  /** false — лише перегляд (куратор, викладач іншої дисципліни, заміна): без ручок і дій. */
  editable: boolean;
  onMove: (from: number, to: number) => void;
  onEdit: (topic: DraftTopic) => void;
  onRemove: (topic: DraftTopic) => void;
}

/** Тема їде лише вгору-вниз (пакет @dnd-kit/modifiers не підключено — це його `restrictToVerticalAxis`). */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

const titleOf = (topics: readonly DraftTopic[], id: string | number) => {
  const index = topics.findIndex((t) => t.key === id);
  return index < 0 ? 'тему' : `тему ${index + 1} «${topics[index]?.title ?? ''}»`;
};

/**
 * Теми плану по порядку з розділами. Порядок змінюють перетягуванням за ручку (миша, дотик з короткою затримкою,
 * щоб не заважати прокрутці), клавіатурою (пробіл на ручці, стрілки, пробіл) або пунктами «Вище» / «Нижче» в «⋯»
 * — останні працюють будь-де, навіть де перетягування незручне.
 */
export function TopicPlanList({ topics, editable, onMove, onEdit, onRemove }: TopicPlanListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Узято ${titleOf(topics, active.id)}. Стрілки вгору й вниз переміщують, пробіл ставить, Esc скасовує.`,
    onDragOver: ({ active, over }) => (over ? `${titleOf(topics, active.id)} — на місці ${topics.findIndex((t) => t.key === over.id) + 1}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `Поставлено ${titleOf(topics, active.id)} на місце ${topics.findIndex((t) => t.key === over.id) + 1}.` : 'Переміщення скасовано.'),
    onDragCancel: () => 'Переміщення скасовано.',
  };
  const instructions: ScreenReaderInstructions = {
    draggable: 'Щоб змінити порядок, натисніть пробіл, переміщуйте стрілками вгору й вниз і поставте пробілом. Esc скасовує.',
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = topics.findIndex((t) => t.key === active.id);
    const to = topics.findIndex((t) => t.key === over.id);
    if (from >= 0 && to >= 0) onMove(from, to);
  };

  const list = (
    <ol aria-label="Теми плану" className="flex flex-col divide-y divide-separator rounded-panel border border-default bg-surface">
      {topics.map((topic, index) => (
        <TopicRow
          key={topic.key}
          topic={topic}
          index={index}
          count={topics.length}
          section={sectionBefore(topics, index)}
          editable={editable}
          onMove={onMove}
          onEdit={onEdit}
          onRemove={onRemove}
        />
      ))}
    </ol>
  );

  if (!editable) return list;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      accessibility={{ announcements, screenReaderInstructions: instructions }}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={topics.map((t) => t.key)} strategy={verticalListSortingStrategy}>
        {list}
      </SortableContext>
    </DndContext>
  );
}

interface TopicRowProps {
  topic: DraftTopic;
  index: number;
  count: number;
  section: string | null;
  editable: boolean;
  onMove: (from: number, to: number) => void;
  onEdit: (topic: DraftTopic) => void;
  onRemove: (topic: DraftTopic) => void;
}

function TopicRow({ topic, index, count, section, editable, onMove, onEdit, onRemove }: TopicRowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: topic.key, disabled: !editable });
  const coverage = coverageText(topic);
  const done = topic.coveredPairs >= topic.pairs;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'group relative flex flex-col bg-surface first:rounded-t-panel last:rounded-b-panel',
        isDragging && 'z-10 rounded-control shadow-[var(--shadow-lift)]',
      )}
      data-testid="topic-row"
    >
      {section ? <span className="px-4 pt-4 pb-1 text-caption font-[650] text-secondary sm:ps-12">{section}</span> : null}
      <div className="flex items-start gap-2 px-2 py-3 sm:gap-3 sm:px-4">
        {editable ? (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Перемістити тему ${index + 1}: ${topic.title}`}
            aria-roledescription="тема, яку можна перемістити"
            className="-my-1 flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-muted hover:bg-hover hover:text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:cursor-grabbing sm:size-9 pointer-coarse:size-11"
          >
            <GripVertical aria-hidden="true" className="size-4" />
          </button>
        ) : null}
        <span className={cn('figures w-6 shrink-0 pt-0.5 text-end text-ui text-muted', !editable && 'ms-2')}>{index + 1}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-cell text-primary [overflow-wrap:anywhere]">{topic.title}</span>
          <span className="text-caption text-secondary">
            {topicCaption(topic)}
            {coverage ? <span className={cn(done ? 'text-add' : 'text-secondary')}> · {coverage}</span> : null}
            {topic.id === null ? <span className="text-change"> · нова</span> : null}
          </span>
        </span>
        {editable ? (
          <RowActions
            rowLabel={`тема ${index + 1}`}
            actions={[
              { label: 'Змінити', onSelect: () => onEdit(topic) },
              { label: 'Вище', onSelect: () => onMove(index, index - 1), disabled: index === 0, separatorBefore: true },
              { label: 'Нижче', onSelect: () => onMove(index, index + 1), disabled: index === count - 1 },
              { label: 'Видалити', tone: 'danger', onSelect: () => onRemove(topic), separatorBefore: true },
            ]}
          />
        ) : null}
      </div>
    </li>
  );
}
