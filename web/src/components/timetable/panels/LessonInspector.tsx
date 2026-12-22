import { ArrowLeft, Move, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import type { TimetableConflict } from '@/api/timetable';
import type { TemplateLessonDto } from '@/api/types';
import { Button } from '@/components/ui';
import { LessonDetailsCard } from '../board/LessonDetailsCard';

interface LessonInspectorProps {
  lesson: TemplateLessonDto;
  conflicts: readonly TimetableConflict[];
  editable: boolean;
  busy: boolean;
  onBack: () => void;
  onEdit: (lesson: TemplateLessonDto) => void;
  onMove: (lesson: TemplateLessonDto) => void;
  onTogglePin: (lesson: TemplateLessonDto) => void;
  onDelete: (lesson: TemplateLessonDto) => void;
}

export function LessonInspector({ lesson, conflicts, editable, busy, onBack, onEdit, onMove, onTogglePin, onDelete }: LessonInspectorProps) {
  return (
    <section aria-label="Вибрана пара" className="flex min-h-0 flex-col rounded-panel border border-separator bg-surface">
      <div className="shrink-0 border-b border-separator p-2">
        <Button size="sm" variant="ghost" onClick={onBack} iconStart={<ArrowLeft aria-hidden="true" className="size-4" />}>
          До конфліктів
        </Button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4" aria-live="polite">
        <LessonDetailsCard lesson={lesson} conflicts={conflicts} inspector />
      </div>
      {editable ? (
        <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-separator p-3">
          <Button size="sm" variant="primary" onClick={() => onEdit(lesson)} disabled={busy} iconStart={<Pencil aria-hidden="true" className="size-3.5" />}>
            Змінити
          </Button>
          <Button size="sm" onClick={() => onMove(lesson)} disabled={busy} iconStart={<Move aria-hidden="true" className="size-3.5" />}>
            Перемістити
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onTogglePin(lesson)}
            disabled={busy}
            iconStart={lesson.pinned ? <PinOff aria-hidden="true" className="size-3.5" /> : <Pin aria-hidden="true" className="size-3.5" />}
          >
            {lesson.pinned ? 'Відкріпити' : 'Закріпити'}
          </Button>
          <Button
            size="sm"
            variant="danger-ghost"
            onClick={() => onDelete(lesson)}
            disabled={busy}
            iconStart={<Trash2 aria-hidden="true" className="size-3.5" />}
          >
            Видалити
          </Button>
        </div>
      ) : null}
    </section>
  );
}
