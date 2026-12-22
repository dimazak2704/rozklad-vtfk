import { Plus } from 'lucide-react';
import type { AbsenceDto, ChangeDto, Uuid } from '@/api/types';
import { Button, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { strandedOf, tallyWith, type LessonEntry } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import type { LessonsStatus } from './useChangesWorkspace';

interface AbsenceStripProps {
  absences: readonly AbsenceDto[];
  entries: readonly LessonEntry[];
  /** Зміни з «Інших змін», чий викладач відсутній (`strandedChanges`). */
  stranded: readonly ChangeDto[];
  /** Чиї пари ще не відомі: для них не кажемо «усе вирішено». */
  lessonsStatus?: ReadonlyMap<Uuid, LessonsStatus>;
  selectedId: Uuid | null;
  onSelect: (id: Uuid) => void;
  onAdd: () => void;
}

/**
 * Show unresolved lesson counts only after the teacher's lessons have loaded.
 */
export function AbsenceStrip({ absences, entries, stranded, lessonsStatus, selectedId, onSelect, onAdd }: AbsenceStripProps) {
  const name = useTeacherLabel();
  return (
    <div role="group" aria-label="Відсутні викладачі" className="flex flex-wrap items-center gap-2">
      {absences.map((absence) => {
        const selected = absence.id === selectedId;
        const { open: left, waiting: waits } = tallyWith(
          entries.filter((e) => e.absence.id === absence.id),
          strandedOf(absence, stranded),
        );
        const unknown = lessonsStatus?.has(absence.id) ?? false;
        const state = left > 0 ? `, без рішення: ${left}` : waits > 0 ? `, чекає відповіді: ${waits}` : ', усе вирішено';
        return (
          <Tooltip key={absence.id} content={left > 0 && !unknown ? `Без рішення: ${left}` : null} side="bottom" align="start">
            <button
              type="button"
              aria-pressed={selected}
              aria-label={`${name(absence.teacher)}${unknown ? '' : state}`}
              onClick={() => onSelect(absence.id)}
              className={cn(
                'inline-flex h-10 items-center gap-2 rounded-control border px-3 text-ui font-semibold pointer-coarse:h-11',
                'transition-[background-color,border-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                selected
                  ? 'border-accent bg-selected text-accent active:bg-selected-hover active:duration-0'
                  : 'border-default bg-surface text-secondary hover-fine:bg-hover hover-fine:text-primary active:bg-active active:duration-0',
              )}
            >
              {name(absence.teacher)}
              {left > 0 && !unknown ? (
                <span aria-hidden="true" className="inline-grid min-h-5 min-w-5 place-items-center rounded-tag bg-change-subtle px-1 text-caption font-bold text-change figures">
                  {left}
                </span>
              ) : null}
            </button>
          </Tooltip>
        );
      })}
      <Tooltip content={null} shortcut="n">
        <Button variant="ghost" size="sm" onClick={onAdd} iconStart={<Plus aria-hidden="true" className="size-4" />}>
          Додати відсутність
        </Button>
      </Tooltip>
    </div>
  );
}
