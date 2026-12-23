import { CalendarDays, ChevronDown } from 'lucide-react';
import { useId } from 'react';
import { useChanges } from '@/api/admin-daily';
import { usePublicSchedule } from '@/api/public';
import type { IsoDate, LessonView, TeacherRef, Uuid } from '@/api/types';
import { Button, failedToLoad, Skeleton, StaleNote } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatWeekdayDate } from '@/lib/date';
import { cohortText } from '../format';
import { useTeacherLabel } from '../useTeacherLabel';
import { dayCells, isClash, type DayCell } from './day-schedule';

/** Пара, яку вирішуємо: група (когорта), номер і дата. */
export type DayLesson = Pick<LessonView, 'id' | 'pair' | 'group' | 'subgroup'>;

interface DayScheduleProps {
  date: IsoDate;
  lesson: DayLesson;
  /** Кандидат (null — варіант без викладача: перестановка, «Пари не буде»). */
  teacher: TeacherRef | null;
  /**
   * Пара, з якою варіант і так працює (обʼєднання підгруп: пара кандидата з іншою підгрупою), — не збіг, навіть
   * якщо вона в кандидата саме на парі, яку заміняють.
   */
  ignoreLessonId?: Uuid | null;
}

interface RowProps {
  label: string;
  cells: DayCell[];
  lesson: DayLesson;
  owner: 'teacher' | 'group';
  status?: string;
  ignoreLessonId?: Uuid | null;
}

function Row({ label, cells, lesson, owner, status, ignoreLessonId }: RowProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="flex min-w-0 items-baseline gap-2 text-caption">
        <span className="truncate font-semibold text-primary">{label}</span>
        {status ? <span className="shrink-0 text-muted">{status}</span> : null}
      </p>
      <ol aria-label={label} className="grid grid-cols-8 gap-1">
        {cells.map((cell) => {
          const replaced = cell.pair === lesson.pair;
          // у кандидата на парі, яку заміняють, уже щось є: це видно бурштином
          const clash = replaced && owner === 'teacher' && isClash(cell, ignoreLessonId);
          return (
            <li
              key={cell.pair}
              className={cn(
                'flex min-w-0 flex-col items-center gap-px rounded-tag border px-0.5 py-1 text-center',
                replaced ? 'border-accent bg-selected' : cell.text ? 'border-separator bg-surface' : 'border-transparent',
                clash && 'border-change bg-change-subtle',
              )}
            >
              <span aria-hidden="true" className="text-meta text-muted figures">
                {cell.pair}
              </span>
              <span aria-hidden="true" title={cell.full ?? undefined} className={cn('w-full truncate text-meta', cell.text ? 'font-semibold text-primary' : 'text-muted')}>
                {cell.text ?? '·'}
              </span>
              <span className="sr-only">
                {`${cell.pair} пара: ${cell.full ?? (owner === 'teacher' ? 'вільний(а)' : 'немає пари')}${replaced ? ' — пара, яку заміняють' : ''}`}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Смужка пар 1–8 на дату: пари кандидата і пари групи, пара, яку заміняють, підсвічена. Дані — ті самі публічні
 * розклади, що й «Які пари зачепить» (кеш спільний), з накладеними рішеннями дня, які ще не опубліковано
 * (зміни дати, той самий запит, що й екран «Заміни»; після рішення він оновлюється). На телефоні вісім вузьких
 * клітинок, назви обрізаються, а повний текст є для читача екрана й у підказці миші.
 */
export function DayScheduleStrip({ date, lesson, teacher, ignoreLessonId }: DayScheduleProps) {
  const name = useTeacherLabel();
  const groupSchedule = usePublicSchedule('GROUP', lesson.group.id, date, date);
  const teacherSchedule = usePublicSchedule('TEACHER', teacher?.id, date, date, { enabled: teacher !== null });
  const changes = useChanges(date);
  const loading = groupSchedule.isPending || changes.isPending || (teacher !== null && teacherSchedule.isPending);
  const queries = [groupSchedule, changes, teacher ? teacherSchedule : null];
  const groupLabel = cohortText(lesson);

  if (loading) {
    return (
      <div role="status" aria-label="Завантажуємо розклад дня…" className="flex flex-col gap-2">
        {Array.from({ length: teacher ? 2 : 1 }, (_, key) => (
          <Skeleton key={key} className="h-12 w-full" />
        ))}
      </div>
    );
  }
  if (queries.some(failedToLoad)) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-caption text-secondary">
        Не вдалося завантажити розклад дня.
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            for (const query of queries) if (query?.isError) void query.refetch();
          }}
        >
          Спробувати ще
        </Button>
      </p>
    );
  }

  const groupCells = dayCells(groupSchedule.data, 'group', { ownerId: lesson.group.id, subgroup: lesson.subgroup, changes: changes.data });
  const teacherCells = teacher ? dayCells(teacherSchedule.data, 'teacher', { ownerId: teacher.id, changes: changes.data }) : null;
  const teacherFree = teacherCells?.every((cell) => cell.text === null) ?? false;

  return (
    <div className="flex flex-col gap-2.5" aria-label={`Розклад дня: ${formatWeekdayDate(date)}`} role="group">
      {teacher && teacherCells ? <Row
          label={name(teacher)}
          cells={teacherCells}
          lesson={lesson}
          owner="teacher"
          status={teacherFree ? 'цього дня пар немає' : undefined}
          ignoreLessonId={ignoreLessonId}
        /> : null}
      <Row label={groupLabel} cells={groupCells} lesson={lesson} owner="group" />
      <StaleNote queries={queries} what="розклад дня" />
    </div>
  );
}

/**
 * Перемикач «Розклад дня» і смужка під ним. Згорнуто за замовчуванням: смужка — довідка, не головна дія.
 */
export function DayScheduleToggle({ open, onOpenChange, ...props }: DayScheduleProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button
        variant="ghost"
        size="sm"
        // -ms-3 = px-3 кнопки: іконка стає на край тексту над нею, тоновання наведення виступає назовні
        className="-ms-3 self-start"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => onOpenChange(!open)}
        iconStart={<CalendarDays aria-hidden="true" className="size-4" />}
        iconEnd={<ChevronDown aria-hidden="true" className={open ? 'size-4 rotate-180' : 'size-4'} />}
      >
        Розклад дня
      </Button>
      {open ? (
        <div id={id}>
          <DayScheduleStrip {...props} />
        </div>
      ) : null}
    </div>
  );
}
