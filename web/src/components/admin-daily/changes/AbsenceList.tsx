import { Check, ChevronRight, FilePlus2, Plus } from 'lucide-react';
import type { AbsenceDto, ChangeDto, Uuid } from '@/api/types';
import { Button, Skeleton, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { PAIR_FORMS_GEN, plural } from '@/lib/labels';
import { absenceCaption } from './absence-caption';
import { strandedOf, tallyWith, type LessonEntry } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import type { LessonsStatus } from './useChangesWorkspace';

interface AbsenceProgressProps {
  entries: readonly LessonEntry[];
  /** Зміни з «Інших змін», які мав би провести цей відсутній. */
  stranded?: readonly ChangeDto[];
  status?: LessonsStatus;
}

/** Summarise progress once per absence. A pending reply is not a resolved lesson. */
export function AbsenceProgress({ entries, stranded = [], status }: AbsenceProgressProps) {
  // пари ще їдуть — тиха смужка тієї ж висоти, а не хибне «пар немає» чи «вирішено 1 з 3»
  if (status === 'pending') {
    return (
      <span className="flex h-[1.125rem] items-center">
        <Skeleton className="h-2.5 w-28" />
        <span className="sr-only">завантажуємо пари</span>
      </span>
    );
  }
  if (status === 'failed') return <span className="text-caption text-muted">пари не вдалося завантажити</span>;
  const { done, waiting, total } = tallyWith(entries, stranded);
  if (total === 0) return <span className="text-caption text-muted">пар у цей період немає</span>;
  const waitingText = waiting > 0 ? `${waiting} ${waiting === 1 ? 'чекає' : 'чекають'} відповіді` : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {done === total ? (
        <span className="inline-flex items-center gap-1 text-caption text-add">
          <Check aria-hidden="true" className="size-3.5" />
          усе вирішено
        </span>
      ) : done + waiting === total ? (
        <span className="text-caption font-[550] text-change">{waitingText}</span>
      ) : (
        <span className="text-caption text-secondary">
          вирішено <span className="figures">{done}</span> з <span className="figures">{total}</span>
          <span className="sr-only"> {plural(total, PAIR_FORMS_GEN)}</span>
          {waitingText ? <span className="text-change"> · {waitingText}</span> : null}
          {/* серед пар цього викладача їх немає: кажемо, де шукати */}
          {stranded.length > 0 ? <span className="text-change"> · перевірте «Інші зміни»</span> : null}
        </span>
      )}
    </span>
  );
}

interface AbsenceListProps {
  absences: readonly AbsenceDto[];
  entries: readonly LessonEntry[];
  /** Зміни з «Інших змін», чий викладач відсутній (`strandedChanges`). */
  stranded?: readonly ChangeDto[];
  /** Відсутності, чиї пари ще не відомі (`useChangesWorkspace`). */
  lessonsStatus?: ReadonlyMap<Uuid, LessonsStatus>;
  selectedId: Uuid | null;
  onSelect: (id: Uuid) => void;
  onAdd: () => void;
  /** Телефон: «Нова зміна» поруч із «Додати відсутність» — у шапці на вузькому екрані її немає. */
  onAddChange?: () => void;
  loading: boolean;
  /** Телефон: рядок веде на наступний рівень (стрілка), а не просто підсвічується. */
  drill?: boolean;
  /** Подання «Тиждень»: у підписі одноденної відсутності — день і дата. */
  showDates?: boolean;
}

/** Колонка «Відсутні»: хто, коли й чому, і скільки пар уже вирішено. Вибір показує пари цього викладача. */
export function AbsenceList({ absences, entries, stranded = [], lessonsStatus, selectedId, onSelect, onAdd, onAddChange, loading, drill = false, showDates = false }: AbsenceListProps) {
  const name = useTeacherLabel();
  if (loading && absences.length === 0) {
    return (
      <div className="flex flex-col gap-1 px-1" aria-hidden="true">
        {[0, 1, 2].map((key) => (
          <div key={key} className="flex flex-col gap-2 px-3 py-3">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1" aria-label="Відсутні викладачі">
        {absences.map((absence) => {
          const own = entries.filter((e) => e.absence.id === absence.id);
          const selected = !drill && absence.id === selectedId;
          return (
            <li key={absence.id}>
              <button
                type="button"
                aria-pressed={drill ? undefined : selected}
                onClick={() => onSelect(absence.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-control px-3 py-3 text-start pointer-coarse:min-h-14',
                  'transition-[background-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
                  // натискання — на крок темніша заливка без зсуву; обраний — на крок від свого тла
                  selected
                    ? 'bg-selected ring-1 ring-inset ring-[var(--border-color-accent-subtle)] active:bg-selected-hover active:duration-0'
                    : 'hover-fine:bg-hover active:bg-active active:duration-0',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="wrap-anywhere text-cell font-[650] text-primary">{name(absence.teacher)}</span>
                  <span className="text-caption text-secondary">{absenceCaption(absence, showDates)}</span>
                  {/* коментар викладача («Інше: що саме») бачить лише диспетчер — тут, без відкриття діалогу */}
                  {absence.comment?.trim() ? (
                    <span className="line-clamp-2 text-caption text-muted">«{absence.comment.trim()}»</span>
                  ) : null}
                  <AbsenceProgress entries={own} stranded={strandedOf(absence, stranded)} status={lessonsStatus?.get(absence.id)} />
                </span>
                {drill ? <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted rtl:rotate-180" /> : null}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-1 border-t border-separator pt-2">
        {/* текст ясний; підказка лише нагадує клавішу, як у «Нової зміни» */}
        <Tooltip content={null} shortcut="n">
          <Button variant="ghost" size="sm" onClick={onAdd} iconStart={<Plus aria-hidden="true" className="size-4" />}>
            Додати відсутність
          </Button>
        </Tooltip>
        {onAddChange ? (
          <Button variant="ghost" size="sm" onClick={onAddChange} iconStart={<FilePlus2 aria-hidden="true" className="size-4" />}>
            Нова зміна
          </Button>
        ) : null}
      </div>
    </div>
  );
}
